import type { ScriptContext, ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot, TaskResult, TaskRunner } from "../common/types.js";
import { GAP_SWIPE_MAX_MS, GAP_SWIPE_MIN_MS, PAGE_TRANSITION_CHECKS, PAGE_TRANSITION_INTERVAL_MS, TASK_WALL_LIMIT_MS } from "../common/config.js";
import { goBack, readFrame, returnToHome, settle, settleRandom, swipeGapUp, tapNode, waitUntilLeftPage } from "../common/screen.js";
import { isOnHomeRoute } from "../common/navigation.js";
import { applyGuards } from "../common/guard.js";

import {
  DETAIL_DONE_WORDS,
  DETAIL_NAV_WORDS,
  DETAIL_PAGE_WORDS,
} from "../features/sign-in/words.js";
import { readBrowseProgress } from "../features/sign-in/browse-progress.js";

/** 是否在商品详情页（sheet 或整页）。命中任一详情专属词即认，但排除直播间计时。 */
export function isDetailPage(snap: PageSnapshot): boolean {
  if (snap.has("秒后完成") || snap.has("秒后领奖")) return false;
  return DETAIL_PAGE_WORDS.some((w) => snap.has(w));
}

/**
 * 在商品列表里挑一个可点的商品节点。
 * 带价格/销量的是明确的商品卡，优先返回；否则退回屏幕中部“像商品标题”的中长文本，
 * 绝不点导航词（返回/搜索/购物车…），避免点跑偏。
 */
export function pickProductCard(snap: PageSnapshot): ScreenNode | null {
  const candidates: ScreenNode[] = [];
  for (const node of snap.nodes) {
    const text = node.text.replace(/\s/g, "");
    if (!text || DETAIL_NAV_WORDS.some((w) => text.includes(w))) continue;
    if (/[¥￥]/.test(text) || /\d+\s*(人付款|已售|付款)/.test(text)) return node;
    if (text.length >= 4 && text.length <= 40 && /[\u4e00-\u9fff]/.test(text)) {
      candidates.push(node);
    }
  }
  if (candidates.length === 0) return null;
  const middle = snap.height / 2;
  return candidates.reduce((best, node) =>
    Math.abs(node.center.y - middle) < Math.abs(best.center.y - middle) ? node : best,
  );
}

/** 从标题「查看3个优惠宝贝(2/3)」取目标个数；标题取不到时用角标分母，再回退 3。 */
function readTarget(taskTitle: string, before: PageSnapshot): { target: number; done: number } {
  const m = /(\d+)\s*个/.exec(taskTitle);
  const progress = readBrowseProgress(before, taskTitle);
  const target = m ? Number(m[1]) : progress?.[1] ?? 3;
  const done = progress?.[0] ?? 0;
  return { target, done };
}

/**
 * 「查看N个优惠宝贝」：点任务卡标题进商品列表 → 点进商品详情 → 返回算一次 →
 * 凑够 N 个（角标到顶或页面明示完成）。不点购买/加购，不碰“滑动浏览”浮泡。
 */
export const runBrowseDetail: TaskRunner = async (ctx, task, before, home) => {
  const resultBase: TaskResult = {
    ok: false,
    kind: "browse-detail",
    title: task.title,
    evidence: "",
  };

  const { target, done } = readTarget(task.title, before);
  const deadline = Date.now() + TASK_WALL_LIMIT_MS;

  const entry = task.titleNode ?? task.action;
  if (task.needsClick && entry) {
    await tapNode(ctx, entry, "点击优惠宝贝任务卡标题进入商品列表");
  }
  let snap = ctx.params.dryRun
    ? await readFrame(ctx)
    : task.needsClick
      ? await waitUntilLeftPage(ctx, (s) => home.isHome(s), { checks: PAGE_TRANSITION_CHECKS, intervalMs: PAGE_TRANSITION_INTERVAL_MS })
      : await readFrame(ctx);

  ctx.log.info(`开始查看优惠宝贝，要看 ${target} 个${done ? `（已看 ${done} 个）` : ""}`);

  let visits = 0;
  let frames = 0;
  let lastCardKey: string | null = null;
  let rewardSeen = false;

  while (frames < 240 && Date.now() < deadline) {
    if (ctx.signal.aborted) return { ...resultBase, reason: "收到中止信号" };
    frames += 1;

    const guard = await applyGuards(ctx, snap);
    if (guard === "stop") return { ...resultBase, reason: "命中风控限制，已停止" };
    if (guard === "handled") {
      snap = await readFrame(ctx);
      continue;
    }

    // 完成文案：页面明示“已完成/已发奖/任务完成”即停止。
    if (DETAIL_DONE_WORDS.some((w) => snap.has(w))) {
      rewardSeen = true;
      resultBase.evidence = "页面明示优惠宝贝任务已完成";
      ctx.log.decide("优惠宝贝任务完成", resultBase.evidence);
      break;
    }

    // 角标到顶是最硬的证据；角标中间涨动只记数，不提前停止。
    const progress = readBrowseProgress(snap, task.title);
    if (progress && progress[1] > 0 && progress[0] >= progress[1]) {
      rewardSeen = true;
      resultBase.evidence = `进度角标到顶 ${progress[0]}/${progress[1]}`;
      ctx.log.decide("优惠宝贝全部看完", resultBase.evidence);
      break;
    }

    // 计够目标次数即完成（角标未读取到时的回退）。
    if (visits >= target) {
      rewardSeen = true;
      resultBase.evidence = `已看 ${visits}/${target} 个商品详情`;
      ctx.log.decide("优惠宝贝任务完成", resultBase.evidence);
      break;
    }

    // 已经在详情里：确认后返回，算一次浏览。
    if (isDetailPage(snap)) {
      await goBack(ctx, "优惠宝贝详情看完，返回商品列表计一次");
      visits += 1;
      lastCardKey = null;
      // 进度播报由 act 降为 info：不再标橙色「动作」；reason 并入正文保留。
      ctx.log.info(`已看 ${visits}/${target} 个商品｜看完一个商品详情`);
      snap = await settle(ctx, 1000);
      continue;
    }

    // 回到签到页但还没计够：不硬做，交给入口判定；有计次就认已完成。
    if (home.isHome(snap)) {
      if (visits > 0) {
        rewardSeen = true;
        resultBase.evidence = `看满 ${visits}/${target} 个详情后回到${home.label}`;
      } else {
        resultBase.evidence = `未读到商品列表，已回到${home.label}`;
      }
      break;
    }

    // 列表里挑商品卡；点不动（同一张卡重复出现）就从两列中间空隙上滑换一批。
    const card = pickProductCard(snap);
    const key = card ? `${card.text}@${card.center.x},${card.center.y}` : null;
    if (!card || key === lastCardKey) {
      await swipeGapUp(ctx, snap, "换一批商品继续找可点的宝贝");
      snap = await settleRandom(ctx, GAP_SWIPE_MIN_MS, GAP_SWIPE_MAX_MS);
      continue;
    }
    lastCardKey = key;
    await tapNode(ctx, card, "点进优惠宝贝商品详情");
    snap = await settle(ctx, 1500);
  }

  // 收尾：只做少量返回把详情页退出去即可；归位交给入口统一处理。
  // 返回后有过渡帧，用轮询确认，避免读到空帧就多退一次。
  snap = await returnToHome(ctx, (s) => isOnHomeRoute(home, s), "优惠宝贝收尾，退出商品详情", {
    maxBacks: 2,
    settleFrames: 3,
    intervalMs: 400,
    skipEntryProbe: true,
  });

  return {
    ...resultBase,
    ok: rewardSeen || home.isHome(snap),
    rewardSeen,
    evidence: resultBase.evidence || (home.isHome(snap) ? `已回到${home.label}` : "优惠宝贝流程结束"),
  };
};
