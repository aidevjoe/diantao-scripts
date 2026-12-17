import type { ImageMatchResult, NormalizedRegion, ScriptContext } from "@pilot/script-sdk";
import type { PageSnapshot, TaskResult, TaskRunner } from "../common/types.js";
import { LIVE_GRACE_MS, LIVE_POPUP_MAX_TAPS, LIVE_SWIPE_MAX_RETRIES, LIVE_SWIPE_RETRY_COOLDOWN_MS, PAGE_TRANSITION_CHECKS, PAGE_TRANSITION_INTERVAL_MS, TASK_WALL_LIMIT_MS } from "../common/config.js";
import { coOccurs, findAny } from "../common/matcher.js";
import { goBack, readFrame, returnToHome, settle, swipeUp, tapNode, tapPoint, tapRatio, waitUntilLeftPage } from "../common/screen.js";
import { readSecondsInText } from "../common/countdown.js";
import { isOnHomeRoute } from "../common/navigation.js";
import {
  applyGuards,
  hasLivePopup,
  inLiveRoom,
  isProductSheet,
  isLiveLeaveDialog,
} from "../common/guard.js";

import {
  LIVE_REDUCE_TOAST_WORDS,
  LIVE_SWIPE_HINT_WORDS,
  REWARD_DONE_WORDS,
} from "../features/sign-in/words.js";

/**
 * 弹窗下方居中的半透明圆形 X 区域（避开右上角退出直播间 X 与右下角商品卡 X）。
 * 真机 2026-12-17 平板 1600×2560：红包弹窗底部 X 中心 (800,2104)，归一化 y≈0.822。
 * 旧上限 0.82(→2099px) 恰好把这个 X 排除在外，findImage 每帧 0 hit，脚本转而
 * 死点「领」旧坐标 (800,1510)（二次确认弹窗里那是「23:59后失效」文字），弹窗关不掉。
 * 下限 0.58 保留是为了不误命中右上角的退出直播间 X（y≈0.04）。
 */
const POPUP_LOWER_CLOSE_REGION: NormalizedRegion = [0.35, 0.58, 0.65, 0.9];
const POPUP_CLOSE_TEMPLATE = "assets/popup-close.png";
/** findImage 未命中时的回退点：红包弹窗底部 X 实测中心 (800,2104)/1600×2560 ≈ (0.5,0.822)。 */
const POPUP_LOWER_CLOSE_RATIO: readonly [number, number] = [0.5, 0.822];

/** 使用第一层模板匹配（透明 Mask 模式）在弹窗下方居中区域查找关闭 X 图标。 */
async function findPopupCloseImage<T extends import("../common/types.js").BaseParams>(
  ctx: ScriptContext<T>,
): Promise<ImageMatchResult | null> {
  if (typeof ctx.screen.findImage !== "function") return null;
  try {
    return await ctx.screen.findImage(POPUP_CLOSE_TEMPLATE, {
      // 透明 PNG：mask 模式只匹配非透明的白色 X 形状，弹窗红底/直播画面不参与，
      // 与 guard.ts 里 bonus-close.png 已真机验证的参数一致（auto 模式会被背景干扰 0 hit）。
      mode: "mask",
      // 阈值必须高：真机红包弹窗底部 X 在 region 内匹配 score=1.000，
      // 而直播间常驻的其它 X 形状（商品卡角标/装饰 X）mask 匹配只有 0.72~0.77。
      // 2026-12-17 run script-1797478309909：0.72 阈值导致每帧误命中 0.73~0.77 的常驻 X，
      // 被当成弹窗关闭键反复点，看直播从 30 秒拖到 80 秒。0.9 能干净区分两者。
      threshold: 0.9,
      region: POPUP_LOWER_CLOSE_REGION,
      // 真机截图 1600×2560；旧值 1080 会让模板缩放失配导致 0 hit。
      templateBaseWidth: 1600,
      scales: [0.85, 1.0, 1.15],
    });
  } catch (err) {
    ctx.log.warn("findImage 匹配弹窗关闭按钮失败，将使用回退策略", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * 直接用图像匹配关闭直播间弹窗，不依赖任何文案识别。
 *
 * 背景：点淘直播间不断换营销弹窗（「关注主播即可瓜分10万元红包雨」等），
 * 文案词表永远追不上；一旦漏认，弹窗遮住倒计时区、吞掉上滑手势，脚本就卡死。
 * 这类弹窗的关闭键是下方居中的 X（assets/popup-close.png），形态稳定，
 * 因此直接进入直播间后就用模板匹配找它，命中即点，文案认不认得到都无所谓。
 *
 * 安全约束：只在弹窗下方区域 [0.35,0.58,0.65,0.9] 找，避开右上角退出直播间的 X
 * 和右下角商品卡角标。找不到就返回 false，由调用方决定是否按实测 X 位置回退。
 */
async function closePopupByImage<T extends import("../common/types.js").BaseParams>(
  ctx: ScriptContext<T>,
): Promise<ImageMatchResult | null> {
  const hit = await findPopupCloseImage(ctx);
  if (!hit) return null;
  await tapPoint(
    ctx,
    hit.center.x,
    hit.center.y,
    "直播间弹窗下方关闭 X（图像匹配，无需文案识别）",
    { score: hit.score, mode: hit.mode, scale: hit.scale, bounds: hit.bounds },
  );
  ctx.log.decide("图像匹配命中弹窗关闭 X", `score=${hit.score.toFixed(2)}，直接关闭不依赖文案`);
  return ctx.params.dryRun ? null : hit;
}

/** 读到「X秒后完成」的秒数。 */
function readLiveCountdown(snap: PageSnapshot): number | null {
  const node = findAny(snap, ["秒后完成", "秒后领奖"]);
  return node ? readSecondsInText(node.text) : null;
}

/** 直播弹窗：统一用 findImage 找下方关闭 X，命中即点、未命中按实测 X 中心回退。一次最多三次。 */
async function clearLivePopup<T extends import("../common/types.js").BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
): Promise<PageSnapshot> {
  let current = snap;
  for (let tap = 0; tap < LIVE_POPUP_MAX_TAPS; tap += 1) {
    // 商品 sheet 没有弹窗关闭键：交给外层按返回处理，不在这里找 X 或 CTA 空转。
    if (isProductSheet(current)) break;
    if (!hasLivePopup(current)) break;
    // 所有直播弹窗（含「直播惊喜红包」）统一走图像匹配关窗：
    // 真机 2026-12-17 确认红包弹窗下方就有白色 X（(800,2104)），旧版误判成"没有 X、只能点领"，
    // 于二次确认态找不到「领」后按比例死点 (800,1510) 的失效时间文字，永远关不掉。
    // 文案 CTA（我知道了/开心收下）形态各异、词表追不上，统一用 popup-close.png 模板更稳。
    const closed = await closePopupByImage(ctx);
    if (!closed) {
      await tapRatio(
        ctx,
        POPUP_LOWER_CLOSE_RATIO[0],
        POPUP_LOWER_CLOSE_RATIO[1],
        current,
        "直播弹窗底部关闭 X（findImage 未命中，按实测中心回退）",
      );
    }
    current = await settle(ctx, 900);
  }
  return current;
}

/** 看直播：原地等倒计时；只有读到「上滑减时长」提示才上滑，一次提示只滑一次。 */
export const runLive: TaskRunner = async (ctx, task, before, home) => {
  const resultBase: TaskResult = { ok: false, kind: "live", title: task.title, evidence: "" };

  const entry = task.titleNode ?? task.action;
  if (task.needsClick && entry) {
    await tapNode(ctx, entry, "点击任务卡标题进入直播间");
  }
  let snap = ctx.params.dryRun
    ? await readFrame(ctx)
    : await waitUntilLeftPage(ctx, (s) => home.isHome(s), { checks: PAGE_TRANSITION_CHECKS, intervalMs: PAGE_TRANSITION_INTERVAL_MS });
  const guard = await applyGuards(ctx, snap);
  if (guard === "stop") return { ...resultBase, reason: "命中风控限制，已停止" };
  // 守卫刚关掉弹窗时 snap 仍是旧帧，重读一帧再进主循环，避免旧帧误判。
  if (guard === "handled") snap = await readFrame(ctx);

  const deadline = Date.now() + Math.min(TASK_WALL_LIMIT_MS, task.seconds * 1000 + LIVE_GRACE_MS + 30_000);
  let frames = 0;
  /** 减时意图：看到「上滑减时」提示就置位，成功/toast/放弃才清除。
   *  提示显示时长固定、会自己消失，且弹窗在场时走不到提示检测，所以触发依据不能是当前帧 hint，
   *  必须是这个独立意图，否则弹窗清理完提示已消失，就永远补不上这次减时。 */
  let pendingReduce = false;
  let reduceRetries = 0;
  /** 上次减时失败的时间：冷却期内不重试，防止弹窗没关时连续盲滑。 */
  let lastFailedSwipeAt = 0;
  let rewardSeen = false;
  let lastCountdown: number | null = null;
  /** 主循环图像关窗的防误点状态：同一个 X 连点 3 次页面仍没变化，就认定是直播间常驻装饰，本任务内封禁。 */
  let imageCloseHits = 0;
  let imageCloseLast: { x: number; y: number; at: number } | null = null;
  let imageCloseBanned = false;

  while (frames < 240 && Date.now() < deadline) {
    if (ctx.signal.aborted) return { ...resultBase, reason: "收到中止信号" };
    frames += 1;

    const g = await applyGuards(ctx, snap);
    if (g === "stop") return { ...resultBase, reason: "命中风控限制，已停止" };
    if (g === "handled") {
      snap = await readFrame(ctx);
      continue;
    }

    if (REWARD_DONE_WORDS.some((w) => snap.has(w)) || snap.has("已发放")) {
      rewardSeen = true;
      resultBase.evidence = "页面出现奖励发放文案";
      break;
    }
    if (home.isHome(snap)) {
      resultBase.evidence = rewardSeen ? `奖励发放后回到${home.label}` : `回到${home.label}`;
      break;
    }

    // 意图捕获必须放在弹窗处理之前：真机上「上滑减时」提示出现的同时常有弹窗挡着，
    // 若在弹窗分支先 continue，弹窗清完提示已过固定显示时长消失，就再也不知道该减时了。
    // 成功 toast 含「上滑」，会和引导文案凑齐提示词，用它抑制误判成新一轮减时。
    const toastHere = LIVE_REDUCE_TOAST_WORDS.some((w) => snap.has(w));
    if (!toastHere && coOccurs(snap, LIVE_SWIPE_HINT_WORDS, 3) && !pendingReduce) {
      pendingReduce = true;
      reduceRetries = 0;
      ctx.log.debug("记下上滑减时意图", { reason: "提示出现，即使随后被弹窗挡住、提示消失也会补做" });
    }

    const countdown = readLiveCountdown(snap);
    // 只有"有弹窗嫌疑"时才找 X：倒计时还在走、框架词也在，说明没有弹窗挡住计时，
    // 此时满屏找 X 只会反复命中商品卡角标/装饰 X（2026-12-17 score 0.72~0.77 连点 2 分钟）。
    // 弹窗嫌疑 = 词表认出弹窗 / 倒计时被遮住读不到 / 连直播间框架词都没有。
    const popupSuspect = hasLivePopup(snap) || countdown === null || !inLiveRoom(snap);
    if (popupSuspect && !imageCloseBanned) {
      // 未知文案的新弹窗靠图像匹配救场，放在文案分支之前：弹窗遮住倒计时/吞掉上滑手势会卡死。
      const hit = await closePopupByImage(ctx);
      if (hit) {
        const sameSpot =
          imageCloseLast !== null &&
          Date.now() - imageCloseLast.at < 8000 &&
          Math.hypot(hit.center.x - imageCloseLast.x, hit.center.y - imageCloseLast.y) < 40;
        imageCloseHits = sameSpot ? imageCloseHits + 1 : 1;
        imageCloseLast = { ...hit.center, at: Date.now() };
        if (imageCloseHits >= 3) {
          imageCloseBanned = true;
          ctx.log.decide(
            "同一 X 连续命中但页面无变化，停止图像关窗",
            `score=${hit.score.toFixed(2)}，判为直播间常驻装饰，避免继续误点`,
          );
        }
        snap = await settle(ctx, 600);
        continue;
      }
    }

    if (hasLivePopup(snap) || isProductSheet(snap)) {
      snap = await clearLivePopup(ctx, snap);
      if (isProductSheet(snap)) {
        await goBack(ctx, "关掉商品详情弹层，继续直播计时");
        snap = await settle(ctx, 500);
      }
      continue;
    }

    if (countdown !== null && countdown !== lastCountdown) {
      // 纯进度回报，由 act 降为 info：不再标橙色「动作」，但仍在主日志可见。
      ctx.log.info(`看直播，还剩 ${countdown} 秒`);
      lastCountdown = countdown;
    }

    // 是否有减时意图、且不在冷却期。触发依据用 pendingReduce 而非当前帧 hint：
    // 提示显示时长固定会消失，弹窗清理耗时较长，清完时提示可能已经不在，但意图仍在。
    const retryReady = Date.now() - lastFailedSwipeAt >= LIVE_SWIPE_RETRY_COOLDOWN_MS;
    if (pendingReduce && retryReady) {
      if (reduceRetries >= LIVE_SWIPE_MAX_RETRIES) {
        ctx.log.decide("减时重试多次未生效，放弃本轮", `已重试 ${reduceRetries} 次，避免无限上滑`);
        pendingReduce = false;
      } else {
        const beforeCd = countdown;
        ctx.log.act("上滑减少 10 秒时长", `${reduceRetries > 0 ? `重试第 ${reduceRetries} 次，` : ""}当前还剩 ${beforeCd ?? "?"} 秒`);
        // 切换类上滑需要 fling 保留抬手速度，drag 会被判成拖拽而不切换。
        await swipeUp(ctx, snap, "直播间上滑减时长", undefined, "fling");
        reduceRetries += 1;
        snap = await settle(ctx, 1000);
        const afterCd = readLiveCountdown(snap);
        // 生效看倒计时少 8~12s，或读到「成功上滑」toast，两者任一即可。
        const reduced = beforeCd != null && afterCd != null && beforeCd - afterCd >= 8 && beforeCd - afterCd <= 12;
        // 用上滑后的最新帧再读一次 toast：toast 是上滑生效后才出现的，滑前的 snap 里没有。
        const reduceToast = LIVE_REDUCE_TOAST_WORDS.some((w) => snap.has(w));
        if (reduced || reduceToast) {
          ctx.log.decide("减时成功", `剩余时长 ${beforeCd ?? "?"}s → ${afterCd ?? "?"}s`);
          // 成功就清意图，绝不因为提示还在而重复上滑。
          pendingReduce = false;
          reduceRetries = 0;
        } else {
          // 未生效：保留意图，等冷却期过后重试。真机上滑瞬间常有弹窗弹出吃掉手势，
          // 提示显示时长固定会消失，所以能否重试只看 pendingReduce，不看提示在不在。
          lastFailedSwipeAt = Date.now();
          ctx.log.decide("减时未生效，稍后重试", `剩余时长 ${beforeCd ?? "?"}s → ${afterCd ?? "?"}s，可能被弹窗阻塞，冷却后会重新上滑`);
        }
      }
      continue;
    }

    // 倒计时漏读：常用框架词确认仍在直播间，按看够时长 + 宽限回退
    if (countdown === null && inLiveRoom(snap) && Date.now() > deadline - LIVE_GRACE_MS) {
      ctx.log.decide("未读取到倒计时，但仍在直播间", "按看够时长放行", { 最后读到的秒数: lastCountdown });
      rewardSeen = true;
      resultBase.evidence = "常驻框架词确认仍在直播间，按看够时长回退";
      break;
    }

    await ctx.sleep(1200);
    snap = await readFrame(ctx);
  }

  snap = await returnToHome(ctx, (s) => isOnHomeRoute(home, s), `直播任务结束后回到${home.label}`, { skipEntryProbe: true });

  return {
    ...resultBase,
    ok: rewardSeen || home.isHome(snap),
    rewardSeen,
    evidence: resultBase.evidence || (home.isHome(snap) ? `已回到${home.label}` : "直播流程结束"),
  };
};
