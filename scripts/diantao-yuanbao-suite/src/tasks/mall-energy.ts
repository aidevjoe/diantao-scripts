import type { ScriptContext } from "@pilot/script-sdk";
import type { PageSnapshot, TaskResult, TaskRunner } from "../common/types.js";
import {
  MALL_ENERGY_MAX_ROUNDS,
  MALL_ENERGY_MAX_SWIPES,
  MALL_ENERGY_SWIPE_MAX_MS,
  MALL_ENERGY_SWIPE_MIN_MS,
  MALL_ENERGY_WALL_MS,
  PAGE_TRANSITION_CHECKS,
  PAGE_TRANSITION_INTERVAL_MS,
} from "../common/config.js";
import { readFrame, returnToHome, settle, settleRandom, swipeMallUp, tapNode, waitUntilLeftPage } from "../common/screen.js";
import { applyGuards } from "../common/guard.js";
import { REWARD_DONE_WORDS } from "../features/sign-in/words.js";

/**
 * 商城里贴在商品流上的「滑动浏览 N 秒」浮标。
 *
 * 真机 OCR 把它拆成两个节点：「3万元宝+…滑动浏刘览」(浏览误识成浏刘览、粘着商品价格)
 * 在 (798,1009)，独立的「4秒」在 (985,1052)——y 差 43px、x 差 187px。
 * 单节点未读取到完整浮泡，通用 bubbleLines 又因 y 差 >20 拼不起来。
 * 所以这里单独实现：找到含「滑动/浏览」的节点，再在它右下方邻近区找独立秒数节点。
 */
function findMallBrowsePill(snap: PageSnapshot): { text: string; seconds: number | null } | null {
  // 浏览被误识成「浏刘览」「浏政览」：用 浏.{0,2}览 兜住中间插入的噪声字。
  const browseNodes = snap.nodes.filter((n) =>
    /滑动.{0,2}览|浏览|浏.{0,2}览/.test(n.text.replace(/\s/g, "")),
  );
  for (const node of browseNodes) {
    const inline = /(\d{1,3})\s*秒/.exec(node.text.replace(/\s/g, ""));
    if (inline) return { text: node.text, seconds: Number(inline[1]) };
    // 秒数在邻近节点：右下方、y 差 < 90、x 差 < 300。
    const secNode = snap.nodes.find((candidate) => {
      if (candidate === node) return false;
      const m = /^(\d{1,3})\s*秒$/.exec(candidate.text.replace(/\s/g, ""));
      if (!m) return false;
      const dx = candidate.center.x - node.center.x;
      const dy = candidate.center.y - node.center.y;
      return dx >= -60 && dx <= 320 && dy >= -60 && dy <= 100;
    });
    if (secNode) {
      const sec = /(\d{1,3})\s*秒/.exec(secNode.text.replace(/\s/g, ""));
      return { text: `${node.text} ${secNode.text}`, seconds: sec ? Number(sec[1]) : null };
    }
  }
  return null;
}

/** 商城是不是独立页：不是打工主页就算进了商城。 */
function inMall(snap: PageSnapshot, home: { isHome(snap: PageSnapshot): boolean }): boolean {
  return !home.isHome(snap);
}

/**
 * 打工页右上角元宝商城体力卡：点卡片进商城 → 在商品流里只滑「滑动浏览N秒」浮标 →
 * 浮标归零后返回打工页领体力。每天 3 次，做到卡片 +N 浮字消失为止。
 *
 * 铁律（真机实测）：浮标绝不能点，点了跳商品详情，任务作废；只能上滑。
 * 起点落在底部 banner 上也会误跳页，所以固定从 0.85 滑到 0.57 的商品流区域。
 */
export const runMallEnergy: TaskRunner = async (ctx, task, before, home) => {
  const result: TaskResult = { ok: false, kind: "mall-energy", title: task.title, evidence: "" };
  const entry = task.titleNode ?? task.action;
  if (!entry) {
    return { ...result, reason: "未识别到商城体力卡位置" };
  }

  let completedRounds = 0;
  let totalSwipes = 0;
  const observedSeconds: number[] = [];

  for (let round = 1; round <= MALL_ENERGY_MAX_ROUNDS && !ctx.signal.aborted; round += 1) {
    // 进商城
    await tapNode(ctx, entry, `点击右上商城体力卡（第 ${round} 轮）`);
    let snap = ctx.params.dryRun
      ? await readFrame(ctx)
      : await waitUntilLeftPage(ctx, (s) => home.isHome(s), {
          checks: PAGE_TRANSITION_CHECKS,
          intervalMs: PAGE_TRANSITION_INTERVAL_MS,
        });

    // 浮标渲染比页面慢：头一帧未读取到就再等两帧，不能就此放弃。
    let pill = findMallBrowsePill(snap);
    for (let probe = 0; probe < 2 && !pill && !ctx.params.dryRun; probe += 1) {
      snap = await settle(ctx, 1000);
      pill = findMallBrowsePill(snap);
    }

    const started = Date.now();
    let swipes = 0;
    // 发奖 toast 是最硬信号，优先级最高：滑到一半也可能弹「恭喜完成任务，获得50体力」，
    // 此时即便浮标还在也是本轮做完了，立即停止，不再无效滑动。
    let rewardToastSeen = REWARD_DONE_WORDS.some((w) => snap.has(w));
    while (pill && swipes < MALL_ENERGY_MAX_SWIPES && Date.now() - started < MALL_ENERGY_WALL_MS && !ctx.signal.aborted) {
      const guard = await applyGuards(ctx, snap);
      if (guard === "stop") {
        return { ...result, reason: "命中风控限制，已停止" };
      }
      if (guard === "handled") {
        snap = await readFrame(ctx);
        pill = findMallBrowsePill(snap);
        continue;
      }
      if (REWARD_DONE_WORDS.some((w) => snap.has(w))) {
        rewardToastSeen = true;
        break;
      }
      if (pill.seconds != null) observedSeconds.push(pill.seconds);
      // 只滑商品流下部安全带：起点落在卡片/banner 上会误跳页。
      await swipeMallUp(ctx, snap, "商城滑动浏览浮标只认滑，点了跳详情做废任务");
      swipes += 1;
      totalSwipes += 1;
      snap = await settleRandom(ctx, MALL_ENERGY_SWIPE_MIN_MS, MALL_ENERGY_SWIPE_MAX_MS);
      pill = findMallBrowsePill(snap);

      // 浮标一帧未读取到就判滑满太松：真机 OCR 常漏读一帧，实际还剩好几秒。
      // 多读 2 帧确认，且要求最后一次读到的秒数已降到低位（≤2），才是真滑满。
      if (!pill) {
        let reappeared = false;
        for (let probe = 0; probe < 2; probe += 1) {
          snap = await settle(ctx, 700);
          // 发奖 toast 常在这几帧才弹出（浮标先消失），读到即认完成。
          if (REWARD_DONE_WORDS.some((w) => snap.has(w))) {
            rewardToastSeen = true;
            break;
          }
          const again = findMallBrowsePill(snap);
          if (again) {
            reappeared = true;
            pill = again;
            break;
          }
        }
        if (!reappeared) break;
      }
    }

    const lastSecond = observedSeconds[observedSeconds.length - 1] ?? null;
    // 判定优先级：
    // ① 发奖 toast（「恭喜完成任务，获得N体力」）是硬信号——截图证据真机确实弹了，
    //    但 OCR 会漏读，所以读到就认，未读取到走回退。
    // ② 回退：浮标多帧确认消失 + 确实滑过 + 最后秒数已到低位。
    //    步进有平台差异：Android 一次滑 1~2 秒（10→0 约 9 次），iOS 一次滑 2~3 秒
    //    （真机 10→7→3 滑 3 次就浮标消失），所以低位放宽到 ≤3（+1 秒偏移容差）。
    //    秒数仍高（如 7）就浮标消失属漏读，继续滑，不虚报。
    const drained = lastSecond != null && lastSecond <= 3;
    const roundDone =
      rewardToastSeen || (!pill && observedSeconds.length > 0 && (drained || swipes >= 8));
    if (!ctx.params.dryRun) {
      // 商城是独立页，做完必须退回打工页，否则后面的签到/面板全在商城里点空。
      if (inMall(snap, home)) {
        // 注意：这里必须认 home.isHome（打工主页），不能用 isOnHomeRoute——
        // 「元宝商城」命中 CENTER_PAGE_LABELS，会被当成 route[0] 元宝中心"已到位"，
        // 结果卡在商城里不返回。商城页不含打工主页专属词，home.isHome 判定安全。
        snap = await returnToHome(ctx, (s) => home.isHome(s), `商城体力卡第 ${round} 轮结束，退回打工页`, {
          maxBacks: 4,
          settleFrames: 4,
        });
      }
    }

    if (!roundDone) {
      ctx.log.decide(
        `商城体力卡第 ${round} 轮没做成`,
        `滑 ${swipes} 次，秒数 ${observedSeconds[0] ?? "?"}→${lastSecond ?? "?"}，浮标仍在=${pill != null}；没滑满不虚报领奖`,
      );
      break;
    }

    completedRounds += 1;
    ctx.log.decide(
      `商城体力卡第 ${round} 轮完成`,
      rewardToastSeen
        ? `页面弹出发奖提示（恭喜完成任务·获得体力）`
        : `滑 ${swipes} 次，浮标 ${observedSeconds[0]}→${lastSecond ?? 0}（低位消失，OCR 未读到 toast）`,
    );

    // 回到打工页再看卡片：+N 浮字没了就停，不浪费当日次数。
    // 直接通过 home.parseTasks 重新读取，避免反向依赖具体页面目录。
    const stillThere = home.parseTasks(snap).some((t) => t.kind === "mall-energy");
    ctx.log.decide("商城体力卡做完一轮，检查还有没有 +N 浮字", `第 ${round} 轮，卡片仍可做=${stillThere}`);
    if (!stillThere) break;
  }

  const ok = completedRounds > 0;
  result.ok = ok;
  result.rewardSeen = ok;
  result.evidence = ok
    ? `元宝商城体力卡完成 ${completedRounds} 轮，滑 ${totalSwipes} 次，浮标 ${observedSeconds[0]}→${observedSeconds[observedSeconds.length - 1] ?? 0}`
    : "商城体力卡没滑满浮标，不虚报领奖";
  if (!ok) result.reason = "滑满浮标前已停止，不虚报领奖";
  return result;
};
