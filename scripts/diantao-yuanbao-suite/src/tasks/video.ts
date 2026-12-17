import type { ScriptContext } from "@pilot/script-sdk";
import type { BaseParams, PageSnapshot, TaskResult, TaskSpec, TaskRunner } from "../common/types.js";
import {
  PAGE_TRANSITION_CHECKS,
  PAGE_TRANSITION_INTERVAL_MS,
  TASK_WALL_LIMIT_MS,
  VIDEO_SWIPE_MAX_MS,
  VIDEO_SWIPE_MIN_MS,
} from "../common/config.js";
import { coOccurs, findAny } from "../common/matcher.js";
import { readFrame, returnToHome, settle, settleRandom, swipeUp, tapNode, waitUntilLeftPage } from "../common/screen.js";
import { nextHumanDelayMs } from "../common/human.js";
import { readSecondsInText } from "../common/countdown.js";
import { isOnHomeRoute } from "../common/navigation.js";
import { applyGuards } from "../common/guard.js";

import {
  REWARD_DONE_WORDS,
  VIDEO_DONE_WORDS,
  VIDEO_PAUSE_WORDS,
} from "../features/sign-in/words.js";

/** 从页面上读视频倒计时（「X秒后发放奖励」）。 */
function readVideoCountdown(snap: PageSnapshot): number | null {
  const node = findAny(snap, ["秒后发放奖励", "秒后领奖"]) ?? snap.nodes.find((n) => /秒后发放/.test(n.text));
  if (!node) return null;
  return readSecondsInText(node.text);
}

function isPaused(snap: PageSnapshot): boolean {
  return coOccurs(snap, VIDEO_PAUSE_WORDS, 2) || snap.has("上滑继续");
}

function hasReward(snap: PageSnapshot): boolean {
  return (
    VIDEO_DONE_WORDS.some((w) => snap.has(w)) ||
    REWARD_DONE_WORDS.some((w) => snap.has(w))
  );
}

/** 看视频：进短视频流，按页面倒计时推进，暂停即上滑，完成看发奖文案。 */
export const runVideo: TaskRunner = async (ctx, task, before, home) => {
  const resultBase: TaskResult = { ok: false, kind: "video", title: task.title, evidence: "" };

  const entry = task.titleNode ?? task.action;
  if (task.needsClick && entry) {
    await tapNode(ctx, entry, "点击任务卡标题进入短视频流");
  }
  let snap = ctx.params.dryRun
    ? await readFrame(ctx)
    : await waitUntilLeftPage(ctx, (s) => home.isHome(s), { checks: PAGE_TRANSITION_CHECKS, intervalMs: PAGE_TRANSITION_INTERVAL_MS });
  const guard = await applyGuards(ctx, snap);
  if (guard === "stop") return { ...resultBase, reason: "命中风控限制，已停止" };
  // 守卫刚关掉弹窗时，snap 仍是带弹窗的旧帧；重读一帧再进主循环，
  // 避免用旧帧的宿主页标题误判「已回到任务页 = 完成」。
  if (guard === "handled") snap = await readFrame(ctx);

  const deadline = Date.now() + Math.min(TASK_WALL_LIMIT_MS, task.seconds * 1000 + 60_000);
  let frames = 0;
  let nextSwipeWaitMs = nextHumanDelayMs(VIDEO_SWIPE_MIN_MS, VIDEO_SWIPE_MAX_MS);
  let lastSwipeAt = Date.now() - Math.round(nextSwipeWaitMs / 2);
  let rewardSeen = false;
  let landedInLive = false;
  /**
   * 连续未读取到倒计时的帧数。短视频任务的下一集倒计时是靠上滑才出现的：
   * 真机证据「7秒 → 未读取到 → 上滑 → 42秒」，未读取到时若只等待，就会持续到超时。
   * 给 2 帧 OCR 抖动宽限，之后按"这条看完、切下一条"处理，主动上滑触发新倒计时。
   */
  let missingCountdownFrames = 0;

  while (frames < 240 && Date.now() < deadline) {
    if (ctx.signal.aborted) return { ...resultBase, reason: "收到中止信号" };
    frames += 1;

    const g = await applyGuards(ctx, snap);
    if (g === "stop") return { ...resultBase, reason: "命中风控限制，已停止" };
    if (g === "handled") {
      snap = await readFrame(ctx);
      continue;
    }

    if (hasReward(snap)) {
      rewardSeen = true;
      resultBase.evidence = "页面出现奖励发放文案";
      break;
    }
    if (home.isHome(snap)) {
      resultBase.evidence = rewardSeen ? `奖励发放后回到${home.label}` : `回到${home.label}`;
      break;
    }
    if (snap.has("秒后完成") || snap.has("直播抽奖")) landedInLive = true;

    const paused = isPaused(snap);
    const countdown = readVideoCountdown(snap);
    if (countdown === null && !paused) missingCountdownFrames += 1;
    else missingCountdownFrames = 0;

    // 每次切换都在 [VIDEO_SWIPE_MIN_MS, VIDEO_SWIPE_MAX_MS] 内随机采样，避免固定节拍。
    const swipeReady = Date.now() - lastSwipeAt >= nextSwipeWaitMs;
    // 未读取到倒计时且已稳定几帧：这类任务的下一集倒计时靠上滑触发，必须主动滑，
    // 而不是无效等待。landedInLive（误进直播）除外——那边是直播计时，不该按视频滑。
    const shouldSwipe =
      paused ||
      (countdown !== null && countdown > 0 && swipeReady) ||
      (missingCountdownFrames >= 2 && swipeReady && !landedInLive);

    if (shouldSwipe) {
      const reason = paused
        ? "计时暂停了，上滑继续"
        : countdown === null
          ? "连续未读取到倒计时，上滑触发下一集计时"
          : "继续看下一条";
      // 由 act 降为 info：不再标橙色「动作」；reason 并入正文保留，便于排障。
      ctx.log.info(
        `${countdown !== null ? `看视频，还剩 ${countdown} 秒` : "上滑看下一集"}｜${reason}`,
      );
      // 切换下一条依赖抬手 fling，不能用压低末速的 drag。
      await swipeUp(ctx, snap, "上滑切换视频", undefined, "fling");
      lastSwipeAt = Date.now();
      nextSwipeWaitMs = nextHumanDelayMs(VIDEO_SWIPE_MIN_MS, VIDEO_SWIPE_MAX_MS);
      missingCountdownFrames = 0;
      snap = await settleRandom(ctx, 1000, 1500);
      continue;
    }

    if (countdown === null && !paused && frames > 6) {
      ctx.log.decide("暂时未读取到视频倒计时", `已连续 ${missingCountdownFrames} 帧，稳定后上滑触发下一集`);
    }
    await ctx.sleep(nextHumanDelayMs(600, 950));
    snap = await readFrame(ctx);
  }

  // 收尾：返回宿主页；返回后有过渡帧，用轮询确认避免多退。
  snap = await returnToHome(ctx, (s) => isOnHomeRoute(home, s), `视频任务结束后回到${home.label}`, { skipEntryProbe: true });

  if (landedInLive && !rewardSeen) {
    ctx.log.decide("视频任务进了直播间", "这里不做直播计时，交给直播任务处理");
  }

  return {
    ...resultBase,
    ok: rewardSeen || home.isHome(snap),
    rewardSeen,
    evidence: resultBase.evidence || (home.isHome(snap) ? `已回到${home.label}` : "视频流程结束"),
  };
};
