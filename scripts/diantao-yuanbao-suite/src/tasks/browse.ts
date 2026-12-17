import type { ScriptContext } from "@pilot/script-sdk";
import type { BaseParams, PageSnapshot, TaskHome, TaskResult, TaskRunner, TaskSpec } from "../common/types.js";
import {
  BROWSE_COUNTDOWN_END_SEC,
  BROWSE_MISREAD_HIGH_MIN,
  BROWSE_MISREAD_LOW_MAX,
  BROWSE_LONG_PAUSE_CHANCE,
  BROWSE_LONG_PAUSE_EXTRA_MS,
  BROWSE_MAX_FRAMES,
  BROWSE_PER_ROUND_MS,
  BROWSE_START_GRACE_FRAMES,
  BROWSE_SWIPE_MAX_MS,
  BROWSE_SWIPE_MIN_MS,
  BROWSE_WALL_LIMIT_MS,
  BROWSE_WATCH_BUDGET_MS,
  PAGE_TRANSITION_CHECKS,
  PAGE_TRANSITION_INTERVAL_MS,
} from "../common/config.js";
import { findAny } from "../common/matcher.js";
import { goBack, readFrame, settle, settleRandom, swipeUp, tapNode, waitUntilLeftPage } from "../common/screen.js";
import { applyGuards, hasLivePopup, findSafeClose, isProductSheet } from "../common/guard.js";
import { runSearchBrowseLoop } from "./search-browse.js";

import {
  BROWSE_DONE_WORDS,
  BROWSE_LIMIT_WORDS,
  BROWSE_SUCCESS_WORDS,
  CLAIM_WORDS,
  REWARD_DONE_WORDS,
} from "../features/sign-in/words.js";
import {
  hasBrowseTimer,
  readBrowseCountdown,
  readBrowseProgress,
} from "../features/sign-in/browse-progress.js";

/**
 * 倒计时"暴跌"是否是 OCR 漏读十位造成的假读数。
 *
 * 真机证据（小米平板 walk-tasks run script-1797310434048 frame 34/35）：
 * 右上角「滑动浏览N秒」浮标很窄（x≈1472~1571），两位数十位常被 OCR 吞掉：
 *   45→43→3（3.7s 内掉 40 秒）、29→2（2.8s 内掉 27 秒）。
 * 正常倒计时一帧只降 1~3 秒；跌幅超过 BROWSE_COUNTDOWN_MAX_DROP 就是漏读，
 * 若把这种个位数写进 lastCountdown，配合浮泡瞬时漏读就会触发 countdownRunOut
 * 误判"时间到"，把 45 秒浏览任务在 24 秒就提前判完成。
 * 尾声 3→2→1 是小幅递减，不在此列。
 */
export function isCountdownMisread(prev: number | null, next: number): boolean {
  // 只看"两位数掉进个位低位"：40→28→24 这种两位数间的大跨度递减是真机 OCR 连续漏读浮泡
  // 后跳到真实值，属正常，不能拦；43→3、29→2 才是十位被吞的假读数。
  return prev != null && prev >= BROWSE_MISREAD_HIGH_MIN && next <= BROWSE_MISREAD_LOW_MAX;
}

/** 连续点同一个关闭键仍无变化时停止，避免关窗键误命中后每帧无效点击阻塞流程。 */
interface DismissGuard {
  lastKey: string | null;
  streak: number;
}

/** 浏览任务里唯一允许的点击：领奖弹窗。计时条绝不能点。 */
async function clearRewardModal(
  ctx: ScriptContext,
  snap: PageSnapshot,
  guard: DismissGuard,
): Promise<PageSnapshot> {
  const claim = findAny(snap, CLAIM_WORDS);
  const safe = claim ?? findSafeClose(snap);
  if (!safe) {
    guard.lastKey = null;
    guard.streak = 0;
    return snap;
  }
  const key = `${safe.text.trim()}@${safe.center.x},${safe.center.y}`;
  if (key === guard.lastKey) {
    guard.streak += 1;
    if (guard.streak >= 2) {
      ctx.log.decide("领奖弹窗点不掉，停止点击", "继续点击会阻塞流程，改用上滑推进计时", {
        key,
      });
      guard.lastKey = null;
      guard.streak = 0;
      return snap;
    }
  } else {
    guard.lastKey = key;
    guard.streak = 1;
  }
  await tapNode(ctx, safe, "浏览任务每帧点掉领奖弹窗（全程唯一允许的点击）");
  return await settle(ctx, 400);
}

/**
 * 浏览任务：只滑不点计时条，单向上滑。
 *
 * 完成以页面读数为准（进度角标到顶 / 倒计时归零后计时条消失 / 页面自己收回签到页），
 * 墙上时间只是防阻塞的安全阀。达到时间预算也不主动 goBack——页内浏览条做完会自己收回，
 * 主动退出相当于"退出再进"，可能让页面重新载入并再触发一轮。
 */
export async function runBrowseCore<T extends BaseParams>(
  ctx: ScriptContext<T>,
  task: TaskSpec,
  before: PageSnapshot,
  home: TaskHome,
  options: { skipBackToTop?: boolean } = {},
): Promise<TaskResult> {
  const resultBase: TaskResult = { ok: false, kind: "browse", title: task.title, evidence: "" };

  const entry = task.titleNode ?? task.action;
  if (task.needsClick && entry) {
    await tapNode(ctx, entry, "点击浏览任务卡标题进入商品流");
  }
  let snap = ctx.params.dryRun
    ? await readFrame(ctx)
    : task.needsClick
      ? await waitUntilLeftPage(ctx, (s) => home.isHome(s), { checks: PAGE_TRANSITION_CHECKS, intervalMs: PAGE_TRANSITION_INTERVAL_MS })
      : await readFrame(ctx);

  // 预算按页面剩余档位放大；无角标时给下限。完成仍以页面读数为准。
  const initial = task.progress != null
    ? [task.progress, task.progressTotal ?? 0] as [number, number]
    : readBrowseProgress(before, task.title);
  const remainingRounds = initial && initial[1] > initial[0] ? initial[1] - initial[0] : 0;
  let budgetMs = Math.min(
    BROWSE_WALL_LIMIT_MS,
    Math.max(BROWSE_WATCH_BUDGET_MS, remainingRounds * BROWSE_PER_ROUND_MS + 30_000),
  );
  const startedAt = Date.now();
  let deadline = startedAt + budgetMs;
  ctx.log.info(
    initial ? `开始浏览商品，已看 ${initial[0]}/${initial[1]} 轮` : "开始浏览商品",
    { 预计用时: `${Math.round(budgetMs / 1000)} 秒` },
  );

  let frames = 0;
  let swipes = 0;
  let rewardSeen = false;
  /**
   * 是否真的读到过计时浮泡。真机浮泡就在签到页上（页面始终不离开签到页），
   * 必须先看到浮泡、之后它消失才算完成；否则一帧漏读就会把 2/6 误判成做完。
   */
  let sawTimer = hasBrowseTimer(snap);
  /**
   * 起始就看不到浮泡时的宽限：点任务卡后浮泡要 1~2 秒渲染，不能第一帧未读取到就退；
   * 但连续几帧都没有浮泡/角标/倒计时，说明任务早就做完、页面已退出商品流，
   * 此时不应继续滑动，否则会表现为"完成提示之后仍在滑动"。
   */
  let missingStartFrames = 0;
  let lastCountdown: number | null = null;
  let lastProgress: [number, number] | null = initial;
  /** 已完成的轮次（角标当前值），以页面读到的为准，不用执行前的旧值。 */
  let completedRound = 0;
  const dismissGuard: DismissGuard = { lastKey: null, streak: 0 };

  while (frames < BROWSE_MAX_FRAMES && Date.now() < deadline) {
    if (ctx.signal.aborted) return { ...resultBase, reason: "收到中止信号" };
    frames += 1;

    const guard = await applyGuards(ctx, snap);
    if (guard === "stop") return { ...resultBase, reason: "命中风控限制，已停止" };
    if (guard === "handled") {
      snap = await readFrame(ctx);
      continue;
    }

    const progress = readBrowseProgress(snap, task.title);
    const countdown = readBrowseCountdown(snap);
    const timerVisible = hasBrowseTimer(snap);
    const hudDone =
      BROWSE_SUCCESS_WORDS.some((w) => snap.has(w)) ||
      BROWSE_DONE_WORDS.some((w) => snap.has(w)) ||
      snap.has("任务成功");
    const atTop = Boolean(progress && progress[0] >= progress[1]);

    // 0. 「恭喜完成任务，获得N元宝」toast 是最硬的完成信号，但优先级必须让位给
    //    "页面还在浏览流里"这个事实。真机打工页证据：toast「恭喜完成任务，获得100休力」
    //    和下一轮浮泡「滑动浏览29秒」同帧出现、角标才 0/6——这是本轮领奖，不是整条做完。
    //    所以只有 toast + 没有浮泡/角标/倒计时（页面已退出浏览流）才算整体完成；
    //    并且只对"全程没有角标"的纯倒计时任务生效。多轮任务的每一轮都会弹
    //    「恭喜完成任务」，浮泡偶尔漏读一帧就把 0/6 误报成整条做完，导致任务未完成
    //    却提前查找顶部按钮、返回上一页再重进。有角标一律以角标到顶为准。
    //    HUD 整句 BROWSE_DONE_WORDS 同理交给第 3 段按"本轮"处理。
    if (
      lastProgress == null &&
      REWARD_DONE_WORDS.some((w) => snap.has(w)) &&
      !timerVisible &&
      progress == null &&
      countdown == null
    ) {
      const hit = REWARD_DONE_WORDS.find((w) => snap.has(w));
      rewardSeen = true;
      resultBase.evidence = `页面提示领奖完成，且浮泡已消失：${hit}`;
      ctx.log.decide("读到完成领奖提示且浮泡已退，任务完成", resultBase.evidence);
      break;
    }

    // 1. 页面明写"今日已做完"整句：唯一无条件停止的文案
    if (BROWSE_LIMIT_WORDS.some((w) => snap.has(w))) {
      ctx.log.decide("今天的浏览任务已完成", "页面明确提示，停止");
      rewardSeen = true;
      resultBase.evidence = "页面整句提示今日滑动浏览已完成";
      break;
    }

    // 1b. 起始就没有浮泡：给 3 帧渲染宽限，之后连续未读取到浮泡/角标/倒计时就停止。
    //     这不是"浮泡做完了消失"（那要先 sawTimer=true），而是一开始就未进入浏览流，
    //     再滑只会空耗时间——典型是任务已完成、退出后又进来，页面已无浏览文案。
    if (!sawTimer && !timerVisible && progress == null && countdown == null) {
      missingStartFrames += 1;
      if (missingStartFrames >= BROWSE_START_GRACE_FRAMES) {
        ctx.log.decide("页面已经没有浏览任务了", `连续 ${missingStartFrames} 次未识别到进度或倒计时，不再无效滑动`);
        resultBase.evidence = "起始无浏览浮泡，页面已不在浏览流";
        break;
      }
    } else {
      missingStartFrames = 0;
      if (timerVisible || progress != null || countdown != null) sawTimer = true;
    }

    // 2. 进度角标：这是最硬的证据。到顶才整体完成；递增只是本轮结束，继续下一轮。
    //    真机流程：0/6 → 1/6 → … → 6/6，每轮 HUD 都会弹「完成了」，但只有到 6/6 才是整条做完。
    if (progress) {
      lastProgress = progress;
      // 初始帧角标常被 OCR 读坏（如「0品/6)」），预算退化成 100s 下限；
      // 循环里一旦读到合法角标，就按总轮数重算足够预算，避免做到 4/6 时达到时间预算并提前停止。
      // 只涨不缩：读到的总轮数可能因漏读波动，取已见最大值最稳。
      const totalRounds = Math.max(progress[1], initial?.[1] ?? 0);
      const fullBudget = Math.min(
        BROWSE_WALL_LIMIT_MS,
        Math.max(BROWSE_WATCH_BUDGET_MS, totalRounds * BROWSE_PER_ROUND_MS + 30_000),
      );
      if (fullBudget > budgetMs) {
        budgetMs = fullBudget;
        deadline = startedAt + budgetMs;
        ctx.log.decide("按真实角标放大浏览预算", `读到 ${progress[0]}/${progress[1]}，预算放宽到 ${Math.round(budgetMs / 1000)} 秒`);
      }
      if (atTop) {
        rewardSeen = true;
        resultBase.evidence = `进度角标到顶 ${progress[0]}/${progress[1]}`;
        ctx.log.decide("浏览任务全部完成", resultBase.evidence);
        break;
      }
      if (progress[0] > completedRound) {
        completedRound = progress[0];
        // 进度播报由 act 降为 info：不再标橙色「动作」。
        ctx.log.info(`浏览进度 ${progress[0]}/${progress[1]}，继续下一轮｜这一轮看完了`);
      }
    }

    // 3. HUD「完成了」但角标未到顶、计时条还在：这是本轮结束，绝不能当整体完成停止。
    //    （真机常见现象：上一轮 toast 会挂几秒，见 HUD 就停会把多轮虚报成一轮。）
    if (hudDone && timerVisible && !atTop) {
      ctx.log.decide("这一轮看完了，继续下一轮", "页面提示完成，但总进度还没到头");
    }

    // 4. 倒计时：跳回高位=新一轮；记住最后一次读到的秒数，供第 6 段判断
    //    「时间到了 + 浮泡未读取到」的完成信号。不在本段直接停止——倒计时到 1 秒
    //    后浮泡常就消失未读取到了，必须结合"未读取到"这个信号才能判完成。
    if (countdown != null) {
      if (lastCountdown != null && countdown > lastCountdown + 8) {
        // 跳回高位 = 新一轮（如 3→29），照旧重置基准。
        ctx.log.decide("开始新一轮浏览", `剩余时间 ${lastCountdown}s → ${countdown}s`);
        lastCountdown = countdown;
      } else if (isCountdownMisread(lastCountdown, countdown)) {
        // 十位被 OCR 吞掉（43→3、29→2）：本次读数不可信，保留上一个可信值。
        // 否则 lastCountdown 被污染成个位数，浮泡再漏读一帧就会误触发"倒计时走完"完成判据，
        // 把 45 秒任务在 24 秒就提前判完成。真机尾声是逐帧 45→44→…→2→1 正常递减，
        // 每帧跌幅只有 1~3 秒，不会命中暴跌阈值，不影响真实到点收尾。
        ctx.log.debug("倒计时疑似漏读十位，忽略本次读数", {
          上次: `${lastCountdown}s`,
          本次: `${countdown}s`,
        });
      } else {
        lastCountdown = countdown;
      }
    }

    // 5. 记住是否读到过浮泡。浮泡就在签到页上，页面在不在签到页与完成无关，
    //    绝不能用`回到${home.label}`当完成信号——那会让一帧漏读就提前停止。
    if (timerVisible || progress != null || countdown != null) sawTimer = true;

    // 6. 浮泡消失要连续多帧确认才算整条做完，单帧漏读不算。
    //    原实现把 `settledProgress == null` 与 `settledAtTop`（要求 settledProgress 非 null）
    //    写在同一个条件里，两者互斥永不成立，只能无效滑动到预算耗尽。
    //    真机每轮之间浮泡会重置消失一帧，必须看 settle 后的读数：
    //    - 读到角标到顶 / 页面整句完成 → 硬完成，停止；
    //    - 彻底未读取到浮泡和角标 → 再确认一帧，仍未读取到才停止（页内浏览条做完会自己收回）；
    //    - settle 后又读到浮泡 → 只是漏读/轮次重置，继续滑。
    if (sawTimer && !timerVisible && progress == null && countdown == null) {
      ctx.log.decide("进度条暂时消失，等页面稳定", `已看到第 ${completedRound} 轮，暂不继续滑动`);
      const settled = await settle(ctx, 1000);
      const settledTimer = hasBrowseTimer(settled);
      const settledProgress = readBrowseProgress(settled, task.title);
      const settledCountdown = readBrowseCountdown(settled);
      const settledLimit = BROWSE_LIMIT_WORDS.some((w) => settled.has(w));
      const settledAtTop = Boolean(settledProgress && settledProgress[0] >= settledProgress[1]);
      // 「恭喜完成任务，获得100元宝」是最硬的完成信号，优先级最高。
      // 但要在本轮浮泡已消失的 settle 帧里读到才算——多轮任务上一轮的 toast
      // 会挂几秒，若在当前轮浮泡还在时就见 toast 停止，会把多轮虚报成一轮。
      // toast 必须配合"settle 帧里也未读取到浮泡/角标/倒计时"才算整体完成：
      // 真机证据显示 toast 会和下一轮浮泡同帧出现，单看 toast 会把 0/6 误报成做完。
      // 更关键的是只对"全程没有角标"的纯倒计时任务生效：多轮任务（如 0/6、1/6）
      // 上一轮的 toast 会挂几秒，浮泡瞬时漏读一帧就误报整条完成，接着去找顶部按钮、
      // 返回上一页再重进。lastProgress 非 null 说明读到过角标，必须等角标到顶。
      const settledRewardToast =
        lastProgress == null &&
        REWARD_DONE_WORDS.some((w) => settled.has(w)) &&
        !settledTimer && settledProgress == null && settledCountdown == null;
      if (settledRewardToast || settledLimit || settledAtTop) {
        rewardSeen = true;
        resultBase.evidence = settledRewardToast
          ? `页面提示完成领奖：${REWARD_DONE_WORDS.find((w) => settled.has(w))}`
          : settledAtTop
            ? `进度角标到顶 ${settledProgress?.[0]}/${settledProgress?.[1]}`
            : "页面整句提示今日滑动浏览已完成";
        ctx.log.decide("浏览任务完成", resultBase.evidence);
        snap = settled;
        break;
      }
      // 纯倒计时型浮泡（如「搜索宝贝后浏览45秒」，无 x/6 角标）：真机滑到 1 秒
      // 后浮泡就消失未读取到了，永远等不到角标到顶。判据 = 最后一次读到的剩余时间
      // 已接近 0（+1 秒偏移容差）+ settle 后仍未读取到浮泡 + 确实滑过（排除开局残留）。
      // 只有"未读取到"但最后秒数还很高（漏读）时，一律继续滑，避免半路停止。
      // 只对"全程没有角标"的纯倒计时任务生效：有角标的多轮任务，某一轮的
      // 倒计时到 1 秒只是本轮结束（角标 1/6），不能当整条完成——那是之前
      // "HUD 完成但角标未到顶"是已知误判场景。lastProgress 始终为 null 才说明无角标。
      const countdownOnlyTask = lastProgress == null;
      const countdownRunOut =
        countdownOnlyTask &&
        lastCountdown != null &&
        lastCountdown <= BROWSE_COUNTDOWN_END_SEC + 1 &&
        swipes >= 2 &&
        settledTimer === false &&
        settledProgress == null &&
        settledCountdown == null;
      if (countdownRunOut) {
        rewardSeen = true;
        resultBase.evidence = `倒计时读到 ${lastCountdown} 秒后浮泡消失，本轮完成`;
        ctx.log.decide("倒计时走完且浮泡消失，本轮完成", resultBase.evidence);
        snap = settled;
        break;
      }
      // 浮泡"未读取到"绝不等于"任务做完"：真机每轮之间浮泡会重置消失，
      // 角标也会漏读几帧。停止只认角标到顶、页面整句或倒计时走完，其余继续滑。
      ctx.log.decide("进度暂时未读取到，继续浏览", `当前 ${completedRound}/${lastProgress?.[1] ?? "?"} 轮，最后 ${lastCountdown ?? "?"} 秒，不算完成`);
      snap = settled;
      // 不 continue：继续往下走滑动逻辑，真机上滑一下浮泡就会重新出现。
    }

    // 领奖弹窗整屏吞手势，先点掉；活弹窗/商品 sheet 等待或返回
    const cleaned = await clearRewardModal(ctx, snap, dismissGuard);
    if (cleaned !== snap) {
      snap = cleaned;
      continue;
    }
    if (hasLivePopup(snap)) {
      snap = await settle(ctx, 500);
      continue;
    }
    if (isProductSheet(snap)) {
      await goBack(ctx, "关闭商品详情弹层，返回商品流继续浏览计时");
      snap = await settle(ctx, 500);
      continue;
    }

    // 进度播报由 act 降为 info：不再标橙色「动作」；下方 swipeUp 才是真实动作。
    ctx.log.info(
      `${progress ? `浏览进度 ${progress[0]}/${progress[1]}` : "继续浏览商品"}｜${
        countdown != null ? `这一轮还剩 ${countdown} 秒` : "下一页"
      }`,
    );
    await swipeUp(ctx, snap, "单向上滑浏览商品流");
    swipes += 1;
    // 倒计时临近尾声（≤3s）时收紧等待，避免错过浮泡消失的完成判据；
    // 平时在时间段内随机触发，并偶发短停顿模拟看商品。
    const nearEnd = countdown != null && countdown <= 3;
    snap = nearEnd
      ? await settleRandom(ctx, 500, 900)
      : await settleRandom(ctx, BROWSE_SWIPE_MIN_MS, BROWSE_SWIPE_MAX_MS, {
          longPauseChance: BROWSE_LONG_PAUSE_CHANCE,
          longPauseExtraMs: BROWSE_LONG_PAUSE_EXTRA_MS,
        });
  }

  // 达到时间预算只如实停止：不主动 goBack。页内浏览条做完会自己收回，
  // 主动退出相当于"退出再进"，可能表现为任务未完成就返回、随后又继续执行。
  if (frames >= BROWSE_MAX_FRAMES || Date.now() >= deadline) {
    const hit = frames >= BROWSE_MAX_FRAMES ? `帧上限 ${BROWSE_MAX_FRAMES}` : "时间预算";
    ctx.log.decide("浏览达到安全阀，停止本轮", `滑动了 ${swipes} 次，触发${hit}，是否完成仍以页面提示为准`);
    resultBase.evidence = resultBase.evidence || `滑了 ${swipes} 帧后触发${hit}，未在页面读到完成信号`;
  }

  // 滑动浏览完成后、回顶部之前：商品流顶部搜索框可能挂着「搜索宝贝后浏览45秒」任务，
  // 先把它做完（做成一轮就回商品流再看，直到搜索框任务消失），再回顶部。
  if (rewardSeen && !options.skipBackToTop && !ctx.params.dryRun) {
    const searchResult = await runSearchBrowseLoop(ctx, home);
    if (searchResult.rewardSeen) {
      resultBase.evidence = `${resultBase.evidence || ""}；${searchResult.evidence}`;
      snap = await readFrame(ctx);
    }
  }

  // 全部完成后，商品流右下角有「顶部」悬浮键：点它回到列表顶部，
  // 入口循环才能继续解析执行其他任务。「顶部」往往比角标到顶晚一帧出现，
  // 所以先重读一帧再找；严格匹配右下角小按钮，避免误点商品文案里的"顶部"。
  if (rewardSeen && !home.isHome(snap) && !options.skipBackToTop) {
    const findTop = (s: PageSnapshot) =>
      s.nodes.find(
        (n) =>
          n.text.trim() === "顶部" &&
          n.center.y >= s.height * 0.85 &&
          n.center.x >= s.width * 0.7,
      ) ?? null;
    let toTop = findTop(snap);
    if (!toTop) {
      snap = await settle(ctx, 800);
      toTop = findTop(snap);
    }
    if (toTop) {
      await tapNode(ctx, toTop, "浏览任务完成，点右下角「顶部」回列表顶部继续其他任务");
      snap = await settle(ctx, 800);
    } else {
      ctx.log.decide("未找到回顶部的按钮", "任务已完成，继续看下一项");
    }
  }

  const onSignIn = home.isHome(snap);
  return {
    ...resultBase,
    ok: rewardSeen || onSignIn,
    rewardSeen,
    evidence: resultBase.evidence || (onSignIn ? `已回到${home.label}` : "浏览流程结束"),
  };
}

/** 普通浏览任务：完成后回顶部，让下一轮继续解析其他任务。 */
export const runBrowse: TaskRunner = async (ctx, task, before, home) => {
  return await runBrowseCore(ctx, task, before, home);
};
