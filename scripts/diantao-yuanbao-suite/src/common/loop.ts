import type { ScriptContext } from "@pilot/script-sdk";
import {
  CARD_CAROUSEL_MAX_SWIPES,
  CARD_CAROUSEL_SWIPE_MS,
} from "./config.js";
import { ensureHome } from "./navigation.js";
import { pollUntil, readFrame, swipeRatio, swipeLeftOnRow } from "./screen.js";
import { recordTaskRun } from "./store.js";
import { verifyTask } from "../features/sign-in/verify.js";
import { sameTask, stableTitle } from "../features/sign-in/words.js";
import { runTask } from "../tasks/index.js";
import type { BaseParams, EntryResult, PageSnapshot, TaskHome, TaskResult, TaskSpec } from "./types.js";

/** 纯防死循环的绝对上限，不对外暴露；正常靠实时列表判空停止，远大于任务总数。 */
const HARD_TASK_CAP = 500;

/**
 * 随机任务池里「做完一轮又会轮换出同名新卡」的任务类型。
 * 这类任务的完成态靠「页面显示已发奖 / 领奖完成且浮泡消失」核验，不靠按钮变灰；
 * 做完后随机池会再发一张标题相同、按钮仍是「去完成」的新卡，这张新卡本就是新的可做任务。
 * 若把它们记进 completedTitles 按标题去重，就会被误杀成「没有可做的任务了」：
 * - flower/search-flower：「浏览并收集3朵花」做完又轮换同名卡（签到页、打工得体力面板）；
 * - browse：「浏览精选推荐60秒」做完又发同名卡（看短剧赚元宝面板，run script-1797302850506）；
 * - search-browse：「搜索宝贝后浏览45秒」做完同样轮换同名卡（走路做任务赚步数面板，
 *   run script-1797310434048：做完 1 项后同名新卡被标题去重误杀，回面板连续上滑 4 次报「翻到底部」，
 *   明明还有任务却检查不到）。核验同样靠 rewardSeen/已发奖，属同类。
 * - live：摇一摇「做任务赚次数」面板的「看直播60秒」是无进度角标的随机池卡，做完一轮
 *   会轮换出同名新卡（线上 run script-1797450146851-11034f，魅族 20：做完 1 项后回面板，
 *   frame 33 里还有一张带「去完成」的「看直播60秒」，却被标题去重过滤 → 直接上滑 3 次报
 *   「翻到底部」，明明还有任务却检查不到）。核验靠 rewardSeen/奖励文案，不是按钮变灰，属同类。
 *   注意带进度角标的直播卡（如「看直播60秒(1/5)」）由解析层 isProgressDone 处理，不受此影响。
 * 因此这几类恒定跳过标题去重，其余任务（尤其面板里靠按钮文案判完成态的）仍保留去重兜底。
 */
const ROTATING_TASK_KINDS: ReadonlySet<string> = new Set([
  "flower",
  "search-flower",
  "browse",
  "search-browse",
  "live",
]);

/** 该任务是否参与 completedTitles 标题去重（集花/浏览等随机池轮换任务恒定豁免）。 */
export function usesTitleDedupe(task: Pick<TaskSpec, "kind">): boolean {
  return !ROTATING_TASK_KINDS.has(task.kind);
}

/** 从当前帧解析出的卡片锚点推算任务卡行的 y（取按钮中心的中位数）。 */
function cardRowY(tasks: ReadonlyArray<{ action?: { center: { y: number } }; titleNode?: { center: { y: number } } }>): number | null {
  const ys = tasks
    .map((t) => t.action?.center.y ?? t.titleNode?.center.y)
    .filter((y): y is number => typeof y === "number")
    .sort((a, b) => a - b);
  if (ys.length === 0) return null;
  const mid = Math.floor(ys.length / 2);
  return ys.length % 2 ? ys[mid] : (ys[mid - 1] + ys[mid]) / 2;
}

/** 任务卡行的 y 从卡片坐标推算，同时收进屏幕安全范围，避免落到状态栏或底部导航。 */
function clampCardRowY(y: number, height: number): number {
  return Math.max(height * 0.15, Math.min(height * 0.92, y));
}

/** 轻微上滑：把贴底的任务卡行抬进可读区，行程只占半屏，避免翻过整屏任务。 */
async function nudgeCardsIntoView<T extends BaseParams>(ctx: ScriptContext<T>, page: PageSnapshot): Promise<void> {
  const x = Math.round(page.width * 0.5);
  await swipeRatio(ctx, x, Math.round(page.height * 0.86), Math.round(page.height * 0.62), 0.4, "轻轻上滑，让任务卡按钮显示出来");
}

export interface HomeLoopParams extends BaseParams {
  maxRounds?: number;
  taskKinds?: string[];
}

/** 主循环参数里 home 独有的面板行为，由 TaskHome 描述，循环本身不认具体页面。 */
export interface HomeLoopOptions {
  home: TaskHome;
  /** 本入口实际实现的任务类型；未列的类型跳过，绝不误点。 */
  implementedKinds: ReadonlySet<string>;
  /** 入口已经读过的首帧，复用一次避免重复 OCR；只在第一次循环生效。 */
  initialSnap?: PageSnapshot;
}

/**
 * 通用任务循环：归位 → 读实时任务列表 → 按识别顺序锁定一项做到它消失 → 核验 → 下一项。
 * 页面差异（判定、入口、卡片解析、是否轻滑/横滑）全部由 home 提供。
 */
export async function runHomeTasks<T extends HomeLoopParams>(
  ctx: ScriptContext<T>,
  options: HomeLoopOptions,
): Promise<EntryResult> {
  const { home, implementedKinds } = options;
  const dryRun = Boolean(ctx.params.dryRun);
  let firstSnap = options.initialSnap;
  if (ctx.signal.aborted) {
    return {
      status: "skipped",
      reason: "任务启动前已取消",
      summary: "启动前已取消",
      output: {
        page: home.label,
        executed: 0,
        okCount: 0,
        failedCount: 0,
        skipped: 0,
        dryRun,
        aborted: true,
      },
    } satisfies EntryResult;
  }
  // 平台按 taskKinds 过滤执行时可能注入数组；需与本入口实际实现类型取交集，避免未实现类型混入。
  const allowedKinds = Array.isArray(ctx.params.taskKinds)
    ? new Set(ctx.params.taskKinds.filter((k) => implementedKinds.has(k)))
    : implementedKinds;

  ctx.log.info(dryRun ? `${home.label}开始（演练，不实际操作）` : `${home.label}开始执行`, {
    taskTypes: [...allowedKinds].length,
  });

  const results: TaskResult[] = [];
  let executed = 0;
  let carouselSwipes = 0;
  let lastVisibleSignature = "";
  let stagnantSwipes = 0;
  let focusTitle = "";
  let lastCardRowY: number | null = null;
  let noTaskYet = false;
  /** 轻滑只在手机真正进入宿主页那一次做：页面本来就停在那里时没有"进入"动作。 */
  let nudgedOnEntry = false;
  /** once 任务（如商城体力卡）本轮已尝试过的 key，避免执行器做完/失败后主循环重复循环重试。 */
  const attemptedOnce = new Set<string>();
  /** maxAttempts 任务（如面板集花）每个 key 本轮已尝试的次数。 */
  const attemptCounts = new Map<string, number>();
  /**
   * 本轮已核验完成的面板任务稳定标题（去掉进度角标/坐标）。
   * 面板任务的 key 含 Y 坐标，页面刷新后同名任务换位置就成了新 key；
   * 加上 OCR 常漏读灰色「已完成」按钮，同一个浏览任务会被反复重做（真机魅族跑出 1/1 任务连做 18 次）。
   * 这里按语义标题记住已完成项，位置怎么变都不再重复执行。
   */
  const completedTitles = new Set<string>();
  /** 执行前重读帧里连续未找到目标卡的次数；防解析帧与重读帧抖动导致绕过 HARD_TASK_CAP 重复循环。 */
  let vanishStreak = 0;

  while (executed < HARD_TASK_CAP && !ctx.signal.aborted) {
    const frame = firstSnap ?? (await readFrame(ctx));
    firstSnap = undefined;
    const wasOnHome = home.isHome(frame);
    let page = await ensureHome(ctx, home, frame);
    if (!page) {
      if (executed === 0) {
        return {
          status: "skipped",
          reason: `归位${home.label}失败`,
          summary: `未能进入${home.label}，本次不执行任务`,
          output: {
            page: home.label,
            executed: 0,
            okCount: 0,
            failedCount: 0,
            skipped: 0,
            dryRun,
            aborted: ctx.signal.aborted,
          },
        } satisfies EntryResult;
      }
      ctx.log.decide("无法回到任务页，本次停止", `已完成 ${executed} 条，停止本轮执行`);
      break;
    }

    // 页面级准备（切 tab / 展开面板等）在解析前完成；不认识具体控件的页面自己提供 prepare。
    if (home.prepare) page = await home.prepare(ctx, page);

    // 轻滑只在该页面需要、且确实是"从别的页面进来"时做一次
    if (home.nudgeOnEntry && !nudgedOnEntry && !wasOnHome) {
      ctx.log.decide(`刚进入${home.label}，先轻轻上滑让任务按钮显出来`, "页面原本不在任务页");
      await nudgeCardsIntoView(ctx, page);
      page = await readFrame(ctx);
      nudgedOnEntry = true;
    } else if (home.nudgeOnEntry && !nudgedOnEntry) {
      ctx.log.debug("页面本来就在任务页，不重复上滑", {});
    }

    let parsed = home.parseTasks(page);
    // 气泡页的任务标题是动画/图片，端侧 OCR 时有时无（真机 5 帧里只读到 1 帧）。
    // 单帧未读取到就停止会把还有的任务判成"没有"，所以空列表时多读几帧确认。
    if (home.emptyProbeFrames && parsed.every((t) => t.skipReason || !allowedKinds.has(t.kind))) {
      const probe = await pollUntil(
        ctx,
        (snap) => home.parseTasks(snap).some((t) => !t.skipReason && allowedKinds.has(t.kind)),
        { intervalMs: 400, maxFrames: home.emptyProbeFrames },
      );
      if (probe.matched) {
        page = probe.snap;
        parsed = home.parseTasks(page);
      }
    }
    const currentRowY = cardRowY(parsed);
    if (currentRowY != null) lastCardRowY = currentRowY;

    const actionable = parsed.filter((t) => {
      if (t.skipReason || !allowedKinds.has(t.kind)) return false;
      if (t.once && attemptedOnce.has(t.key)) return false;
      if (t.maxAttempts && (attemptCounts.get(t.key) ?? 0) >= t.maxAttempts) return false;
      // 本轮已完成的「无进度角标」任务不再重做（面板刷新导致 key 里的 Y 坐标变了也一样跳过）。
      // 带进度角标的任务不受此限：进度到顶会被解析层排除，重置为 0/N 后应允许新一轮。
      // 靠按钮文案/卡片消失判完成态的页面（签到随机任务池、睡觉气泡）不做标题去重：
      // 已完成卡本就不会被解析出来，轮换/刷新出的同名新卡必须保留，
      // 否则「看直播60秒(0/1)」做完后会被误杀成「没有可做的任务了」。
      // 随机池轮换任务（集花类），即使页面级去重开启也恒定跳过——见 ROTATING_TASK_KINDS。
      if (
        home.dedupeByTitle !== false &&
        usesTitleDedupe(t) &&
        t.progress == null &&
        completedTitles.has(stableTitle(t.title))
      ) return false;
      return true;
    });
    for (const t of parsed) {
      if (t.skipReason && !results.some((r) => r.title === t.title && r.reason === t.skipReason)) {
        results.push({
          ok: false,
          kind: t.kind,
          title: t.title,
          evidence: `跳过：${t.skipReason}`,
          reason: t.skipReason,
        });
      }
    }

    const target = actionable[0] ?? null;
    if (target) {
      if (target.title !== focusTitle) {
        focusTitle = target.title;
        carouselSwipes = 0;
        stagnantSwipes = 0;
        lastVisibleSignature = "";
        ctx.log.decide("接下来做这一项", `「${target.title}」`);
      }

      // 执行前重读一帧并重新定位卡片：上一任务返回后页面可能仍在刷新，解析帧里残留的
      // 旧卡坐标此刻已指向别的任务（真机常见：点集花卡实际进了猜价格游戏
      // 和看直播）。按语义指纹（类型/时长/进度）在当前帧重新找卡，找到就用新坐标；
      // 未找到或已离开任务页就跳过本轮，绝不拿旧坐标下发点击。
      // 注意不能用标题字符串精确比对：OCR 把奖励图标读成 e / ● 会抖动，
      // 精确比对会把还在的卡误判成消失（会导致滑动浏览等任务提前停止）。
      const before = await readFrame(ctx);
      if (!home.isHome(before)) {
        ctx.log.decide("执行前页面已离开任务页", `跳过「${target.title}」，重新归位`);
        continue;
      }
      let refreshed = home.parseTasks(before).find(
        (t) => !t.skipReason && sameTask(t, target),
      );
      // 纯 OCR 下同一张卡会逐帧时隐时现（气泡奖励节点抖到邻列、短标题漏读）。
      // 单帧未找到就记一次 vanish、连续 3 次停止，会把页面明明还有的任务判没。
      // 这里和空列表探测同理：多读几帧确认。
      let relookupFrame = before;
      if (!refreshed) {
        const probe = await pollUntil(
          ctx,
          (snap) => {
            const hit = home.parseTasks(snap).find((t) => !t.skipReason && sameTask(t, target));
            if (hit) refreshed = hit;
            return Boolean(hit);
          },
          { intervalMs: 350, maxFrames: 3 },
        );
        if (refreshed && probe.snap) relookupFrame = probe.snap;
      }
      if (!refreshed) {
        vanishStreak += 1;
        // 页面刷新导致的单帧消失是正常现象，跳过即可；但连续多帧都在解析帧有卡、重读帧没卡
        // 之间抖动时，continue 不增加 executed，会绕过 HARD_TASK_CAP 一直重复循环读 OCR。
        // 连续 3 次判定页面处于不稳定态，主动停止，下一轮入口重新 ensureHome 归位。
        if (vanishStreak >= 3) {
          ctx.log.decide("页面持续刷新，停止本轮", `「${target.title}」连续 ${vanishStreak} 次在执行前重读帧里消失`);
          break;
        }
        ctx.log.decide("目标卡已消失，跳过本轮", `「${target.title}」在重读帧里已不在，页面刚刷新过`);
        continue;
      }
      vanishStreak = 0;
      const liveTarget = {
        ...target,
        titleNode: refreshed.titleNode ?? target.titleNode,
        action: refreshed.action ?? target.action,
      };
      // 重新定位发生在探测帧时，执行器的 before 要用同一帧，保证节点坐标与快照同源。
      if (relookupFrame !== before) {
        ctx.log.debug("重读帧丢了目标卡，探测帧重新定位后执行", { 标题: target.title });
      }

      if (target.once) attemptedOnce.add(target.key);
      if (target.maxAttempts) attemptCounts.set(target.key, (attemptCounts.get(target.key) ?? 0) + 1);
      const taskIndex = executed + 1;
      const taskMeta: Record<string, unknown> = {
        类型: target.kind,
        页面: home.label,
        ...(target.seconds ? { 预计用时: `${target.seconds} 秒` } : {}),
      };
      await ctx.log.step(
        `第 ${taskIndex} 项：${target.title}`,
        async () => {
          const result = await runTask(ctx, target.kind, liveTarget, relookupFrame, home);
          const after = await readFrame(ctx);
          const verified = result.ok && verifyTask(liveTarget, relookupFrame, after, result, home);

          results.push({
            ...result,
            ok: verified,
            evidence: verified ? result.evidence : `核验未通过：${result.evidence || "无完成证据"}`,
          });
          // 核验通过就记下稳定标题，防止面板刷新后同名任务换位被当成新任务重复做。
          //
          // 只记「无进度角标」的任务：这类任务完成后靠按钮变「已完成」判定，
          // 按钮被 OCR 漏读时会反复重做，需要按标题去重兜底（如「浏览精选推荐60秒」）。
          //
          // 带进度角标的任务（如「看视频60秒(0/10)」）绝不记入：
          // 它们做完后角标会重置（10/10 → 0/10 表示新一轮可继续做），
          // 若按去掉进度的稳定标题记住，重置后的 0/10 会被误判成已做过的任务而跳过。
          // 这类任务交给解析层的 isProgressDone 按当前进度值判断即可。
          // 随机池轮换任务（集花类）不记入：做完后同名新卡会再次出现在列表里，
          // 记进去会把下一张同名新卡误判成已做过，导致「还有任务却报没有」。
          if (
            verified &&
            home.dedupeByTitle !== false &&
            usesTitleDedupe(target) &&
            (target.progress == null || target.progressTotal == null)
          ) {
            completedTitles.add(stableTitle(target.title));
          }
          executed += 1;
          ctx.log.decide(
            verified ? `第 ${executed} 项完成：${target.title}` : `第 ${executed} 项未完成：${target.title}`,
            result.evidence,
          );
        },
        taskMeta,
      );
      continue;
    }

    // 当前帧没有可执行卡：横排列表要横滑翻页找后面的卡；竖排长面板（如做任务赚步数）
    // 上滑翻看下方任务；一屏摆得下的页面直接停止。
    if (home.carousel && carouselSwipes < CARD_CAROUSEL_MAX_SWIPES) {
      const y = lastCardRowY;
      if (y != null) {
        const signature = parsed.map((t) => t.key).sort().join("|");
        if (signature === lastVisibleSignature) stagnantSwipes += 1;
        else {
          stagnantSwipes = 0;
          lastVisibleSignature = signature;
        }
        if (stagnantSwipes >= 2) {
          ctx.log.decide("任务卡已翻到最后", `连续 ${stagnantSwipes} 次没有新任务，已完成 ${executed} 项`);
          break;
        }

        carouselSwipes += 1;
        const rowY = clampCardRowY(y, page.height);
        ctx.log.decide("左右翻看任务卡，查找待执行任务", `第 ${carouselSwipes}/${CARD_CAROUSEL_MAX_SWIPES} 次翻看`);
        await swipeLeftOnRow(ctx, page, rowY, "横向滑动任务卡列表查看更多任务", CARD_CAROUSEL_SWIPE_MS / 1000);
        await ctx.sleep(CARD_CAROUSEL_SWIPE_MS);
        continue;
      }
    }

    if (home.verticalScroll && carouselSwipes < 4) {
      const signature = parsed.map((t) => t.title).sort().join("|");
      if (signature === lastVisibleSignature) stagnantSwipes += 1;
      else {
        stagnantSwipes = 0;
        lastVisibleSignature = signature;
      }
      if (stagnantSwipes >= 2) {
        ctx.log.decide("面板任务已翻到底部", `连续 ${stagnantSwipes} 次没有新任务，已完成 ${executed} 项`);
        break;
      }
      carouselSwipes += 1;
      ctx.log.decide("上滑面板查看更多任务", `第 ${carouselSwipes}/4 次翻看`);
      const x = Math.round(page.width * 0.5);
      await swipeRatio(ctx, x, Math.round(page.height * 0.78), Math.round(page.height * 0.45), 0.4, "面板内上滑查看更多任务");
      await ctx.sleep(450);
      continue;
    }

    // 诊断：把当前帧所有卡（含跳过原因）打出来，区分「卡做完真消失了」与
    // 「卡还在但被 OCR 漏读/误判跳过」。真机多次出现「明明有任务却判空停止」。
    const cardDigest = parsed
      .map((t) => `${t.title}${t.skipReason ? `[跳过:${t.skipReason}]` : `[${t.kind}]`}`)
      .join(" | ");
    // 再把当前帧所有 OCR 节点打出来：为便于排查有任务却判空的情况，打印原始节点
    // 判断是「标题 OCR 变体未被 classifyTask 认出」还是「按钮漏读导致配对失败」还是「卡没在屏内」。
    const allNodes = page.nodes
      .filter((n) => n.text.trim())
      .map((n) => `${n.text.trim().slice(0, 20)}@${Math.round(n.center.y)}`)
      .join(" | ");
    ctx.log.decide(
      "没有可做的任务了",
      `页面上 ${parsed.length} 张任务卡，翻看 ${carouselSwipes} 次后没有新任务；卡: ${cardDigest || "(无)"}；全部OCR节点: ${allNodes || "(无)"}`,
    );
    noTaskYet = executed === 0;
    break;
  }

  const aborted = ctx.signal.aborted;
  if (!aborted || executed > 0) {
    await recordTaskRun(ctx, home.id, { executed, skipped: results.length - executed, aborted, results });
  }
  const okCount = results.filter((r) => r.ok).length;
  const skippedCount = results.length - executed;
  const summary = aborted
    ? `已中止（已完成 ${executed} 条，核验通过 ${okCount} 条）`
    : noTaskYet
      ? `当前${home.label}暂无可执行任务`
      : `执行 ${executed} 条任务，核验通过 ${okCount} 条${dryRun ? "（演练）" : ""}`;

  return {
    status: "done",
    ...(aborted ? { reason: "收到中止信号" } : {}),
    summary,
    data: { executed, skipped: skippedCount, results },
    output: {
      page: home.label,
      executed,
      okCount,
      failedCount: executed - okCount,
      skipped: skippedCount,
      dryRun,
      aborted,
    },
  } satisfies EntryResult;
}

export interface PhasedHomeOptions {
  /** 入口日志前缀，如「打工赚元宝」 */
  label: string;
  /** 是否当前已停在面板态 */
  isPanelPage(snap: PageSnapshot): boolean;
  /** 主页阶段标签与任务面 */
  mainLabel: string;
  mainHome: TaskHome;
  /** 面板阶段标签与任务面 */
  panelLabel: string;
  panelHome: TaskHome;
  implementedKinds: ReadonlySet<string>;
}

/**
 * 双阶段任务面通用编排（打工 / 走路 / 摇一摇共用）：
 * 从当前停留的面先做（面板优先或主页优先），首帧复用给第一阶段减少一次读屏。
 */
export async function runPhasedHomeTasks<T extends HomeLoopParams>(
  ctx: ScriptContext<T>,
  options: PhasedHomeOptions,
): Promise<EntryResult> {
  const dryRun = Boolean(ctx.params.dryRun);
  if (ctx.signal.aborted) {
    return {
      status: "skipped",
      reason: "任务启动前已取消",
      summary: "启动前已取消",
      output: {
        page: options.label,
        executed: 0,
        okCount: 0,
        failedCount: 0,
        skipped: 0,
        dryRun,
        aborted: true,
      },
    };
  }

  const initialSnap = await readFrame(ctx);
  const phases: Array<{ label: string; home: TaskHome }> = options.isPanelPage(initialSnap)
    ? [
        { label: `${options.panelLabel}（从当前停留页开始）`, home: options.panelHome },
        { label: options.mainLabel, home: options.mainHome },
      ]
    : [
        { label: options.mainLabel, home: options.mainHome },
        { label: options.panelLabel, home: options.panelHome },
      ];

  const allResults: TaskResult[] = [];
  let totalExecuted = 0;
  let firstStatus: EntryResult["status"] = "done";
  let firstReason: string | undefined;

  for (const [index, phase] of phases.entries()) {
    if (ctx.signal.aborted) break;
    const result = await ctx.log.step(
      phase.label,
      () =>
        runHomeTasks(ctx, {
          home: phase.home,
          implementedKinds: options.implementedKinds,
          ...(index === 0 ? { initialSnap } : {}),
        }),
      { 页面: options.label, 阶段: `${index + 1}/${phases.length}` },
    );
    if (index === 0) {
      firstStatus = result.status;
      firstReason = result.reason;
    }
    allResults.push(...(result.data?.results ?? []));
    totalExecuted += result.data?.executed ?? 0;
  }

  const okCount = allResults.filter((r) => r.ok).length;
  const skippedCount = allResults.length - totalExecuted;
  const aborted = ctx.signal.aborted;
  return {
    status: firstStatus === "skipped" && totalExecuted === 0 ? "skipped" : "done",
    reason: aborted
      ? "收到中止信号"
      : firstStatus === "skipped" && totalExecuted === 0
        ? firstReason
        : undefined,
    summary: aborted
      ? `${options.label}已中止：执行 ${totalExecuted} 项，核验通过 ${okCount} 项`
      : `${options.label}：执行 ${totalExecuted} 项，核验通过 ${okCount} 项`,
    data: { executed: totalExecuted, skipped: skippedCount, results: allResults },
    output: {
      page: options.label,
      executed: totalExecuted,
      okCount,
      failedCount: totalExecuted - okCount,
      skipped: skippedCount,
      dryRun,
      aborted,
    },
  };
}
