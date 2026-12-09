import type { ScriptContext } from "@pilot/script-sdk";
import type { PageSnapshot, TaskResult, TaskRunner } from "../common/types.js";
import {
  FLOWER_MAX_REENTRIES,
  FLOWER_MAX_SCROLLS,
  FLOWER_TARGET_DEFAULT,
  GAP_SWIPE_MAX_MS,
  GAP_SWIPE_MIN_MS,
  PAGE_TRANSITION_CHECKS,
  PAGE_TRANSITION_INTERVAL_MS,
  TASK_WALL_LIMIT_MS,
} from "../common/config.js";
import { findAny } from "../common/matcher.js";
import { backUntil, pollUntil, readFrame, returnToHome, settle, settleRandom, swipeGapUp, tapNode, tapNodePrefix, waitUntilLeftPage } from "../common/screen.js";
import { isOnHomeRoute } from "../common/navigation.js";
import { applyGuards } from "../common/guard.js";

import { FLOWERS_RE, FLOWER_DONE_WORDS, FLOWER_PAGE_WORDS, FLOWER_PICK_LABEL, sameTask } from "../features/sign-in/words.js";

function inFlowerPage(snap: PageSnapshot): boolean {
  return (
    FLOWER_PAGE_WORDS.some((w) => snap.has(w)) ||
    snap.has(FLOWER_PICK_LABEL) ||
    // 真机证据：点花返回 / 上滑后页头「集花领…」会折叠消失，但页面仍有「再收集N朵花」，
    // 这就是集花页本身，不能误判成商品详情而 goBack（会直接退到签到页、前功尽弃）。
    snap.has("再收集") ||
    FLOWER_DONE_WORDS.some((w) => snap.has(w))
  );
}

/** 收集花朵：点「点我收集」，**「已发奖」是唯一完成信号**，未发奖就重进继续收。 */
export const runFlower: TaskRunner = async (ctx, task, before, home) => {
  const resultBase: TaskResult = { ok: false, kind: task.kind, title: task.title, evidence: "" };
  // 目标朵数只用于「点我收集」的点击次数安全阀，不是完成判据——完成只看「已发奖」。
  // 标题被 OCR 截断读不到 N 时记 unknown，日志如实标注，不假装成某个具体数字。
  const m = FLOWERS_RE.exec(task.title);
  const target = m ? Number(m[1]) : null;

  // 入口坐标由主循环在执行前用当前帧重新定位过（见 loop.ts），这里直接用。
  const entry = task.titleNode ?? task.action;
  if (task.needsClick && entry) {
    await tapNode(ctx, entry, "点击任务卡标题进入集花页");
  }
  let snap = ctx.params.dryRun
    ? await readFrame(ctx)
    : await waitUntilLeftPage(ctx, (s) => home.isHome(s), { checks: PAGE_TRANSITION_CHECKS, intervalMs: PAGE_TRANSITION_INTERVAL_MS });
  const deadline = Date.now() + Math.min(TASK_WALL_LIMIT_MS, task.seconds * 1000 + 60_000);
  let frames = 0;
  let clicks = 0;
  let scrolls = 0;
  let reentries = 0;
  let rewardSeen = false;

  while (frames < 240 && Date.now() < deadline) {
    if (ctx.signal.aborted) return { ...resultBase, reason: "收到中止信号" };
    frames += 1;

    const guard = await applyGuards(ctx, snap);
    if (guard === "captcha") return { ...resultBase, reason: "验证码停手" };
    if (guard === "handled") {
      snap = await readFrame(ctx);
      continue;
    }

    // 「已发奖」放在最前：哪怕同帧读到任务页，也先记发奖
    if (FLOWER_DONE_WORDS.some((w) => snap.has(w))) {
      rewardSeen = true;
      resultBase.evidence = "页面显示「已发奖」";
      break;
    }

    if (!inFlowerPage(snap)) {
      // 读不到集花标记时先重试几帧确认，而不是固定等待或直接返回。
      // 只认集花/发奖为目标态：跳转动画中间帧可能短暂命中签到页又回弹，
      // 把签到页算作命中会走「重新点标题」，又变成「进一次退一次」。
      const poll = await pollUntil(
        ctx,
        (s) => inFlowerPage(s) || FLOWER_DONE_WORDS.some((w) => s.has(w)),
        { intervalMs: 400, maxFrames: 3 },
      );
      if (poll.matched) {
        snap = poll.snap;
        continue;
      }
      snap = poll.snap;

      if (home.isHome(snap)) {
        // 关键：不能复用最初那帧的 entry 坐标。真机实测：上一个任务
        // 返回后页面还在刷新，旧集花卡残留在列表上（frame 19），脚本按它的坐标点下去时
        // 真实页面已变成猜价格游戏/看直播（frame 26），点错后回到列表又用同一旧坐标重进，
        // 反复横跳 7 次。改为每轮重读当前任务列表、按语义指纹重新定位卡片：
        // 卡片还在 → 点新坐标；卡片已消失 → 收手，交给主循环重新解析，绝不盲点旧坐标。
        // 用 sameTask 而非标题精确比对，避免奖励图标 OCR 抖动把还在的卡误判成消失。
        const currentCards = home.parseTasks(snap);
        const fresh = currentCards.find((t) => !t.skipReason && sameTask(t, task));
        const freshEntry = fresh?.titleNode ?? fresh?.action ?? null;
        if (freshEntry && reentries < FLOWER_MAX_REENTRIES) {
          reentries += 1;
          await tapNode(ctx, freshEntry, `还没发奖，重新进集花页（第 ${reentries} 次，重新定位卡片）`);
          snap = await waitUntilLeftPage(ctx, (s) => home.isHome(s), {
            checks: PAGE_TRANSITION_CHECKS,
            intervalMs: PAGE_TRANSITION_INTERVAL_MS,
          });
          continue;
        }
        resultBase.evidence = freshEntry
          ? `重进 ${reentries} 次仍未发奖，停止重试`
          : `回到${home.label}，但集花入口不在了，无法继续收集`;
        break;
      }
      // 点花/上滑可能把页面滑出集花页并跳到元宝中心甚至首页。面板在导航路径深处，
      // goBack 只会越退越远（元宝中心→商城→首页→退不动），不能再按次数硬退 6 次。
      // 用统一的 backUntil：命中集花页就停，退不动就立即收手交给主循环 ensureHome 归位。
      const back = await backUntil(
        ctx,
        (s) => inFlowerPage(s) || FLOWER_DONE_WORDS.some((w) => s.has(w)) || isOnHomeRoute(home, s),
        "偏离集花页，逐层返回重试",
        { maxBacks: 3, settleFrames: 4, stallLimit: 2 },
      );
      snap = back.snap;
      if (!back.reached) {
        resultBase.evidence = back.stopped === "stalled"
          ? "返回已到根页面仍回不到集花页，停止空退"
          : "多次返回还是回不到集花页";
        break;
      }
      continue;
    }

    const pick = findAny(snap, [FLOWER_PICK_LABEL]);
    // 点击上限：真机每朵只需 1 次点击，正常 3 朵 3 次就发奖。留 2 倍+3 的余量
    // 覆盖漏点/重进；原来 6 倍+18（=36）太宽，发奖漏读时会一直点到 36 次，
    // 日志出现「11/3 朵」这种荒谬进度。完成仍只看「已发奖」。
    const clickCap = (target ?? FLOWER_TARGET_DEFAULT) * 2 + 3;
    if (pick && clicks < clickCap) {
      clicks += 1;
      const progressText = target !== null ? `${clicks}/${target} 朵` : `第 ${clicks} 朵`;
      // 进度播报由 act 降为 info：不再标橙色「动作」；点到按钮后紧跟的下发动作本身另有记录。
      ctx.log.info(`收集花朵 ${progressText}｜点到「点我收集」`);
      // OCR 常把「点我收集」和相邻商品文案粘成一行，按前缀文字定位按钮，避免误点。
      await tapNodePrefix(ctx, pick, FLOWER_PICK_LABEL, `收集第 ${clicks} 朵`);
      snap = await settle(ctx, 2000);
      await ctx.sleep(800);
      continue;
    }

    // 当前屏没有「点我收集」= 这一屏的商品都收集过了（按钮长在商品卡上，收过就没了），
    // 正确动作是上滑找下一批带按钮的商品，不是点任意商品卡。上滑保持为主路径。
    if (scrolls >= FLOWER_MAX_SCROLLS) {
      resultBase.evidence = `翻了 ${scrolls} 页还没领到奖励`;
      break;
    }
    scrolls += 1;
    // 这个页面需要避免滚动惯性，显式使用 drag；其他任务保持默认滑动语义。
    await swipeGapUp(ctx, snap, "从两列中间空隙上滑找下一朵花", "drag");
    snap = await settleRandom(ctx, GAP_SWIPE_MIN_MS, GAP_SWIPE_MAX_MS);
  }

  // 收尾：回任务页。返回后有过渡帧，必须用轮询确认，不能读到一帧空就再退一次。
  if (FLOWER_DONE_WORDS.some((w) => snap.has(w))) rewardSeen = true;
  snap = await returnToHome(ctx, (s) => isOnHomeRoute(home, s), `集花结束后回到${home.label}`, { skipEntryProbe: true });

  return {
    ...resultBase,
    ok: rewardSeen,
    rewardSeen,
    evidence:
      resultBase.evidence ||
      (rewardSeen ? "已领到奖励" : `没领到奖励（点了 ${clicks} 朵 / 翻了 ${scrolls} 页 / 重进 ${reentries} 次）`),
  };
};
