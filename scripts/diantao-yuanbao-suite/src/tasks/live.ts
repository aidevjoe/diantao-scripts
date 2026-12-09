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
  findSafeClose,
  isLiveLeaveDialog,
} from "../common/guard.js";

import {
  LIVE_REDUCE_TOAST_WORDS,
  LIVE_SWIPE_HINT_WORDS,
  REWARD_DONE_WORDS,
} from "../features/sign-in/words.js";

/**
 * 直播间红包弹窗：真机有两种文案，都要认。
 * - 「直播惊喜红包」+「限本直播间使用」
 * - 「主播新人红包」+「限本场直播使用」（当前真机现场）
 * 只认前者会让后者掉进通用弹窗分支，找不到 CTA 就反复"未见可点关闭键"空转。
 */
/** 弹窗下方居中的半透明圆形 X 区域（避开右上角退出直播间 X 与右下角商品卡 X）。 */
const POPUP_LOWER_CLOSE_REGION: NormalizedRegion = [0.35, 0.58, 0.65, 0.82];
const POPUP_CLOSE_TEMPLATE = "assets/popup-close.png";

function isRedPacketPopup(snap: PageSnapshot): boolean {
  const title = snap.has("直播惊喜红包") || snap.has("主播新人红包");
  const scope = snap.has("限本直播间") || snap.has("限本场直播");
  return title && scope;
}

/** 使用第一层模板匹配（透明 Mask 模式）在弹窗下方居中区域查找关闭 X 图标。 */
async function findPopupCloseImage<T extends import("../common/types.js").BaseParams>(
  ctx: ScriptContext<T>,
): Promise<ImageMatchResult | null> {
  if (typeof ctx.screen.findImage !== "function") return null;
  try {
    return await ctx.screen.findImage(POPUP_CLOSE_TEMPLATE, {
      mode: "auto",
      threshold: 0.78,
      region: POPUP_LOWER_CLOSE_REGION,
      templateBaseWidth: 1080,
      scales: [0.9, 1.0, 1.1],
    });
  } catch (err) {
    ctx.log.warn("findImage 匹配弹窗关闭按钮失败，将回退兜底策略", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** 读到「X秒后完成」的秒数。 */
function readLiveCountdown(snap: PageSnapshot): number | null {
  const node = findAny(snap, ["秒后完成", "秒后领奖"]);
  return node ? readSecondsInText(node.text) : null;
}

/** 直播弹窗：只点安全关闭键 / CTA，一次窗口最多三次。 */
async function clearLivePopup<T extends import("../common/types.js").BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
): Promise<PageSnapshot> {
  let current = snap;
  for (let tap = 0; tap < LIVE_POPUP_MAX_TAPS; tap += 1) {
    // 商品 sheet 不能在这里找关闭键：它没有白名单 CTA，会被误判成"直播弹窗未见可点关闭键"
    // 反复空转几帧，最后还是靠外层 goBack 才关掉。直接退出交给外层按返回处理。
    if (isProductSheet(current)) break;
    if (!hasLivePopup(current)) break;
    // 红包弹窗不点「领」（会领红包+自动关注主播），也不点右上角 X（那是退出直播间）。
    // 优先用 ctx.screen.findImage("assets/popup-close.png") 在弹窗下方居中区域定位半透明圆形 X，
    // 未命中时再回退到实测比例坐标 (0.5, 0.72)。
    if (isRedPacketPopup(current)) {
      const closeHit = await findPopupCloseImage(ctx);
      if (closeHit) {
        await tapPoint(
          ctx,
          closeHit.center.x,
          closeHit.center.y,
          "红包弹窗下方关闭 X（findImage 模板匹配）",
          { score: closeHit.score, mode: closeHit.mode, scale: closeHit.scale, bounds: closeHit.bounds },
        );
      } else {
        await tapRatio(ctx, 0.5, 0.72, current, "红包弹窗下方关闭区（findImage 未命中，按比例兜底）");
      }
      current = await settle(ctx, 600);
      continue;
    }
    const cta = findAny(current, ["领取并使用", "我知道了", "开心收下", "立即领取"]);
    const close = cta ?? findSafeClose(current);
    if (close) {
      await tapNode(ctx, close, "关闭直播营销弹窗，避免遮挡计时区");
      current = await settle(ctx, 600);
      continue;
    }
    const closeHit = await findPopupCloseImage(ctx);
    if (closeHit) {
      await tapPoint(
        ctx,
        closeHit.center.x,
        closeHit.center.y,
        "关闭直播营销弹窗下方 X（findImage 模板匹配）",
        { score: closeHit.score, mode: closeHit.mode, scale: closeHit.scale, bounds: closeHit.bounds },
      );
      current = await settle(ctx, 600);
      continue;
    }
    ctx.log.decide("弹窗暂时没有可点的关闭键", "先不盲点，等下一帧再看");
    await ctx.sleep(500);
    current = await readFrame(ctx);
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
  if (guard === "captcha") return { ...resultBase, reason: "验证码停手" };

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

  while (frames < 240 && Date.now() < deadline) {
    if (ctx.signal.aborted) return { ...resultBase, reason: "收到中止信号" };
    frames += 1;

    const g = await applyGuards(ctx, snap);
    if (g === "captcha") return { ...resultBase, reason: "验证码停手" };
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

    if (hasLivePopup(snap) || isProductSheet(snap)) {
      snap = await clearLivePopup(ctx, snap);
      if (isProductSheet(snap)) {
        await goBack(ctx, "关掉商品详情弹层，继续直播计时");
        snap = await settle(ctx, 500);
      }
      continue;
    }

    const countdown = readLiveCountdown(snap);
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
          // 没生效：保留意图，等冷却期过后重试。真机上滑瞬间常有弹窗弹出吃掉手势，
          // 提示显示时长固定会消失，所以能否重试只看 pendingReduce，不看提示在不在。
          lastFailedSwipeAt = Date.now();
          ctx.log.decide("减时没生效，稍后重试", `剩余时长 ${beforeCd ?? "?"}s → ${afterCd ?? "?"}s，可能被弹窗阻塞，冷却后会重新上滑`);
        }
      }
      continue;
    }

    // 倒计时漏读：常用框架词确认仍在直播间，按看够时长 + 宽限兜底
    if (countdown === null && inLiveRoom(snap) && Date.now() > deadline - LIVE_GRACE_MS) {
      ctx.log.decide("读不到倒计时，但仍在直播间", "按看够时长放行", { 最后读到的秒数: lastCountdown });
      rewardSeen = true;
      resultBase.evidence = "常驻框架词确认仍在直播间，按看够时长兜底";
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
