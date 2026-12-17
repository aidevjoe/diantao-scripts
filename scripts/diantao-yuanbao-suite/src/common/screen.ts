import type { ScriptContext, ScreenNode, ScreenSnapshot } from "@pilot/script-sdk";
import type { BaseParams, PageSnapshot } from "./types.js";
import { MAX_FRAMES_PER_LOOP } from "./config.js";
import { type HumanDelayOptions, type SwipeProfileKind, nextHumanDelayMs, planSwipeGesture } from "./human.js";
import {
  LEAVE_CONFIRM_CONTEXT_WORDS,
  LEAVE_CONFIRM_STRONG_LABELS,
  LEAVE_CONFIRM_WEAK_LABELS,
  LIVE_LEAVE_STAY_LABELS,
  TOP_BACK_BUTTON_LABELS,
} from "../features/sign-in/words.js";

/**
 * 整页读屏：统一纯 OCR。活动页是图片+动画，控件树常未读取到且 dumpHierarchy 慢（偶发卡满 10s
 * 会让整条 run 超时失败）；OCR 更快、节点更完整，标题与按钮都是整段文本而非拆字。
 */
export async function readFrame<T extends BaseParams>(
  ctx: ScriptContext<T>,
): Promise<PageSnapshot> {
  // minScore 0.25：活动页部分控件（如直播红包弹窗「领取后自动关注」下方的 X）OCR 置信度约 0.3，
  // 平台默认 0.4 会把它过滤掉。降阈值让这些节点可读，仍走纯 ocr 不触发慢 dumpHierarchy。
  const snap: ScreenSnapshot = await ctx.screen.read({ source: "ocr", minScore: 0.25 });
  return toPageSnapshot(snap);
}

export function toPageSnapshot(snap: ScreenSnapshot): PageSnapshot {
  const text = snap.nodes.map((n) => n.text).filter(Boolean).join(" ");
  const matches = (node: ScreenNode, label: string | RegExp): boolean => {
    if (typeof label === "string") {
      if (node.text.includes(label)) return true;
      // OCR 可能把标题识别成带空格的「签 到 赢 元 宝」；去空格再匹配一次，只增加命中不改原行为。
      const plain = label.replace(/\s/g, "");
      return Boolean(plain) && node.text.replace(/\s/g, "").includes(plain);
    }
    return label.test(node.text);
  };
  return {
    ...snap,
    text,
    find(label) {
      return this.nodes.find((n) => matches(n, label)) ?? null;
    },
    findAll(label) {
      return this.nodes.filter((n) => matches(n, label));
    },
    has(label) {
      return this.nodes.some((n) => matches(n, label));
    },
  };
}

export interface PollOptions {
  timeoutMs?: number;
  intervalMs?: number;
  initialDelayMs?: number;
  minChecks?: number;
  /** 帧数上限；防止按墙上时间收尾时测试替身重复循环。 */
  maxFrames?: number;
}

/** 轮询整页 OCR 直到条件命中或超时；循环带 signal 与帧数双保险。 */
export async function pollUntil<T extends BaseParams>(
  ctx: ScriptContext<T>,
  predicate: (snap: PageSnapshot) => boolean,
  options: PollOptions = {},
): Promise<{ matched: boolean; snap: PageSnapshot; frames: number }> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const intervalMs = options.intervalMs ?? 500;
  const initialDelayMs = options.initialDelayMs ?? 0;
  const minChecks = options.minChecks ?? 1;
  const maxFrames = options.maxFrames ?? MAX_FRAMES_PER_LOOP;
  const deadline = Date.now() + timeoutMs;

  if (initialDelayMs > 0) await ctx.sleep(initialDelayMs);

  let snap = await readFrame(ctx);
  let frames = 1;
  if (predicate(snap)) return { matched: true, snap, frames };

  while (frames < maxFrames && (frames < minChecks || Date.now() < deadline)) {
    if (ctx.signal.aborted) return { matched: false, snap, frames };
    const waitMs = Date.now() < deadline
      ? Math.min(intervalMs, Math.max(100, deadline - Date.now()))
      : Math.min(intervalMs, 500);
    await ctx.sleep(waitMs);
    if (ctx.signal.aborted) return { matched: false, snap, frames };
    snap = await readFrame(ctx);
    frames += 1;
    if (predicate(snap)) return { matched: true, snap, frames };
  }
  return { matched: false, snap, frames };
}

/** 等待固定毫秒并重读一帧（用于弹窗淡入 / 页面稳定）。 */
export async function settle<T extends BaseParams>(
  ctx: ScriptContext<T>,
  ms: number,
): Promise<PageSnapshot> {
  await ctx.sleep(ms);
  return await readFrame(ctx);
}

/** 在时间段内随机等待并重读一帧，打破固定周期节拍。 */
export async function settleRandom<T extends BaseParams>(
  ctx: ScriptContext<T>,
  minMs: number,
  maxMs: number,
  options?: HumanDelayOptions,
): Promise<PageSnapshot> {
  const waitMs = nextHumanDelayMs(minMs, maxMs, options);
  ctx.log.debug("拟人化随机等待", { waitMs, minMs, maxMs });
  await ctx.sleep(waitMs);
  return await readFrame(ctx);
}

/** 点击节点中心；dryRun 下只记日志不产生动作。 */
export async function tapNode<T extends BaseParams>(
  ctx: ScriptContext<T>,
  node: ScreenNode,
  reason: string,
): Promise<boolean> {
  ctx.log.debug(`点击「${node.text}」`, { reason, x: node.center.x, y: node.center.y });
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过真实点击", { center: node.center });
    return false;
  }
  await ctx.device.click(node.center.x, node.center.y);
  return true;
}

/**
 * 点击节点文本里的指定前缀，而不是整节点中心。
 * OCR 会把「点我收集」按钮和相邻商品文案粘成一行（「点我收集补贴产减15%」或
 * 「…尼龙布鞋面不易钻风最点我收集」，bounds 可达 400+px），整节点中心落在商品卡上、
 * 点进去就是商品详情。按前缀字符在整行中的位置比例定位按钮：按钮在行首时商品标题字号
 * 更小、会挤占比例，往左收紧 0.65；按钮在行尾时按原比例即可（真机验证可收集）。
 */
export async function tapNodePrefix<T extends BaseParams>(
  ctx: ScriptContext<T>,
  node: ScreenNode,
  prefix: string,
  reason: string,
): Promise<boolean> {
  const [left, top, right, bottom] = node.bounds;
  const text = node.text.replace(/\s/g, "");
  const cleanPrefix = prefix.replace(/\s/g, "");
  const at = text.indexOf(cleanPrefix);
  // 前缀不在文本里就退回节点中心，不改变原有行为。
  if (at < 0 || right <= left) return await tapNode(ctx, node, reason);
  const clean = text === cleanPrefix;
  const ratio = text.length > 0 ? (at + cleanPrefix.length / 2) / text.length : 0.5;
  // 行首粘连：商品标题占宽比字符数多，比例会偏右，收紧到按钮内。
  const adjusted = at === 0 && !clean ? ratio * 0.65 : ratio;
  const x = clean ? Math.round((left + right) / 2) : Math.round(left + (right - left) * adjusted);
  const y = Math.round((top + bottom) / 2);
  ctx.log.debug(`点击「${cleanPrefix}」`, { reason, x, y, nodeText: node.text, stitched: !clean });
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过真实点击", { x, y });
    return false;
  }
  await ctx.device.click(x, y);
  return true;
}

export interface StableTapOptions {
  /** 连续两帧按钮中心的允许位移（像素）。超过就认为页面还在滑动。 */
  tolerancePx?: number;
  /** 复核帧数；默认 2 帧，足以覆盖 iOS 上滑后的惯性余波。 */
  confirmFrames?: number;
}

function nodeCenter(node: ScreenNode): { x: number; y: number } {
  return node.center ?? {
    x: (node.bounds[0] + node.bounds[2]) / 2,
    y: (node.bounds[1] + node.bounds[3]) / 2,
  };
}

/**
 * 等按钮在连续两帧里位置稳定后再点它。
 *
 * 集花页的「点我收集」是压在商品卡上的小胶囊：上滑后 iOS 还有惯性余波，
 * 单帧 OCR 读到的是按钮旧位置，松手后卡片继续滚，点击落到商品卡就进详情。
 * Android 的 swipe 是步进式、松手即停，所以同样代码很少复现。
 * 这不是按平台加分支，而是统一要求「按钮稳定才点」，两端都受益。
 */
export async function tapStablePrefix<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  prefix: string,
  reason: string,
  options: StableTapOptions = {},
): Promise<{ tapped: boolean; snap: PageSnapshot }> {
  const tolerance = options.tolerancePx ?? 12;
  const confirmFrames = options.confirmFrames ?? 2;
  let current = snap;
  let previous = current.find(prefix);

  for (let frame = 0; frame < confirmFrames; frame += 1) {
    current = await readFrame(ctx);
    const candidate = current.find(prefix);
    if (!candidate) {
      previous = null;
      continue;
    }
    if (previous) {
      const a = nodeCenter(previous);
      const b = nodeCenter(candidate);
      if (Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance) {
        await tapNodePrefix(ctx, candidate, prefix, reason);
        return { tapped: true, snap: current };
      }
    }
    previous = candidate;
  }

  return { tapped: false, snap: current };
}

/**
 * 按绝对逻辑坐标点击；dryRun 下只记日志不产生动作。
 * 用于 `ctx.screen.findIcon` / `findImage` 返回的逻辑中心坐标点击。
 */
export async function tapPoint<T extends BaseParams>(
  ctx: ScriptContext<T>,
  x: number,
  y: number,
  reason: string,
  meta?: Record<string, unknown>,
): Promise<boolean> {
  const rx = Math.round(x);
  const ry = Math.round(y);
  ctx.log.debug("按视觉坐标点击", { reason, x: rx, y: ry, ...meta });
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过真实点击", { x: rx, y: ry });
    return false;
  }
  await ctx.device.click(rx, ry);
  return true;
}

/**
 * 按比例坐标点击；dryRun 下只记日志不产生动作。
 * 用于 OCR 低置信度（<0.4 被平台过滤）、未读取到节点但位置稳定的控件。
 */
export async function tapRatio<T extends BaseParams>(
  ctx: ScriptContext<T>,
  xRatio: number,
  yRatio: number,
  snap: PageSnapshot,
  reason: string,
): Promise<boolean> {
  const x = Math.round(snap.width * xRatio);
  const y = Math.round(snap.height * yRatio);
  ctx.log.debug("按比例点击", { reason, x, y });
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过真实点击", { x, y });
    return false;
  }
  await ctx.device.click(x, y);
  return true;
}

/** 按比例坐标滑动；dryRun 下只记日志不产生动作。 */
export async function swipeRatio<T extends BaseParams>(
  ctx: ScriptContext<T>,
  x: number,
  y1: number,
  y2: number,
  durationSec = 0.7,
  reason = "滑动页面",
  mode?: "drag" | "fling",
): Promise<boolean> {
  ctx.log.debug(reason, { from: [Math.round(x), Math.round(y1)], to: [Math.round(x), Math.round(y2)], mode: mode ?? "drag" });
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过真实滑动", { x, y1, y2 });
    return false;
  }
  await ctx.device.swipe(x, y1, x, y2, durationSec, mode);
  return true;
}

/** 按场景安全区执行拟人化上滑（起终点、滑距、微斜角度与时长均随机）；dryRun 下只记日志。 */
async function swipeHuman<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  kind: SwipeProfileKind,
  reason: string,
  baseDurationSec?: number,
  mode?: "drag" | "fling",
  lane?: string,
): Promise<boolean> {
  const g = planSwipeGesture(snap.width, snap.height, kind, { baseDurationSec });
  ctx.log.debug(reason, {
    ...(lane ? { lane } : {}),
    profile: kind,
    from: [g.x1, g.y1],
    to: [g.x2, g.y2],
    distancePx: g.y1 - g.y2,
    durationSec: g.durationSec,
    mode: mode ?? "drag",
  });
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过真实滑动", g as unknown as Record<string, unknown>);
    return false;
  }
  await ctx.device.swipe(g.x1, g.y1, g.x2, g.y2, g.durationSec, mode);
  return true;
}

/** 向上滑动一屏（从下部到上部），用于商品流 / 短视频 / 直播分页。 */
export async function swipeUp<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  reason: string,
  durationSec?: number,
  mode?: "drag" | "fling",
): Promise<boolean> {
  const kind: SwipeProfileKind = mode === "fling" ? "video" : "browse";
  return await swipeHuman(ctx, snap, kind, reason, durationSec, mode);
}

/** 从两列商品中间的空隙上滑，避免在卡片上滑误进商品详情。 */
export async function swipeGapUp<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  reason: string,
  mode?: "drag" | "fling",
): Promise<boolean> {
  return await swipeHuman(ctx, snap, "gap", reason, undefined, mode, "两列商品中间空隙");
}

/** 元宝商城体力卡专用上滑：严格避开底部 banner，只在商品流下部安全带内随机滑动。 */
export async function swipeMallUp<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  reason: string,
): Promise<boolean> {
  return await swipeHuman(ctx, snap, "mall", reason, undefined, undefined, "商城商品流下部安全带");
}

/**
 * 在指定 y 行从右往左横滑，用于翻出横向滚动任务卡列表里首屏之外的卡片。
 * fromX/toX 用比例坐标，y 用绝对像素（任务卡行的中心 y，由调用方从已解析卡片推算）。
 */
export async function swipeLeftOnRow<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  y: number,
  reason: string,
  durationSec = 0.5,
  mode?: "drag" | "fling",
): Promise<boolean> {
  const x1 = Math.round(snap.width * 0.82);
  const x2 = Math.round(snap.width * 0.18);
  const cy = Math.round(y);
  ctx.log.debug(reason, { from: [x1, cy], to: [x2, cy], mode: mode ?? "drag" });
  if (ctx.params.dryRun) return false;
  await ctx.device.swipe(x1, cy, x2, cy, durationSec, mode);
  return true;
}

/** 执行返回；dryRun 下只记日志。 */
export async function goBack<T extends BaseParams>(
  ctx: ScriptContext<T>,
  reason: string,
): Promise<boolean> {
  ctx.log.act("执行返回", reason);
  if (ctx.params.dryRun) return false;
  await ctx.device.back();
  return true;
}

/** 向当前焦点输入框输入文本；dryRun 下只记日志不产生动作。 */
export async function inputText<T extends BaseParams>(
  ctx: ScriptContext<T>,
  text: string,
  reason: string,
): Promise<boolean> {
  ctx.log.act("输入文本", `${reason}（${text}）`);
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过真实输入", { text });
    return false;
  }
  await ctx.device.inputText(text);
  return true;
}

/** 发送按键；dryRun 下只记日志不产生动作。 */
export async function pressKey<T extends BaseParams>(
  ctx: ScriptContext<T>,
  key: Parameters<ScriptContext<T>["device"]["pressKey"]>[0],
  reason: string,
): Promise<boolean> {
  ctx.log.act(`按键「${key}」`, reason);
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过真实按键", { key });
    return false;
  }
  await ctx.device.pressKey(key);
  return true;
}

/** 页面指纹：节点文本排序拼接，用于判断一次返回是否真的推进了页面。 */
export function pageFingerprint(snap: PageSnapshot): string {
  return snap.nodes
    .map((n) => n.text)
    .filter(Boolean)
    .sort()
    .join("|");
}

/**
 * 查找「主动离开页面」时的确认退出按钮（残忍离开 / 确认离开 / 离开 / 确认 / Leave）。
 * 仅在明确要退出页面（如 backUntil / returnToHome / ensureHome 返回）时调用；
 * 任务进行中的守卫（applyGuards）仍坚持点「继续做任务」绝不离开。
 */
export function findLeaveConfirmQuit(snap: PageSnapshot): ScreenNode | null {
  for (const label of LEAVE_CONFIRM_STRONG_LABELS) {
    const hit = snap.find(label);
    if (hit) return hit;
  }
  const hasLeaveContext = LEAVE_CONFIRM_CONTEXT_WORDS.some((w) => snap.has(w));
  if (!hasLeaveContext) return null;
  for (const node of snap.nodes) {
    const text = node.text.replace(/\s/g, "");
    if (!text) continue;
    if (LIVE_LEAVE_STAY_LABELS.some((stay) => text.includes(stay))) continue;
    if (LEAVE_CONFIRM_WEAK_LABELS.some((label) => text === label || text.toLowerCase() === label.toLowerCase())) {
      return node;
    }
  }
  return null;
}

/**
 * 在顶部导航栏左上角区域查找显式「返回 / Back」文本按钮。
 * 严格限定 y <= 14% 且 x <= 35%，避免误点正文里的「返回顶部」或活动卡。
 */
export function findTopLeftBackButton(snap: PageSnapshot): ScreenNode | null {
  const maxY = snap.height * 0.14;
  const maxX = snap.width * 0.35;
  return (
    snap.nodes.find((n) => {
      const c = nodeCenter(n);
      if (c.y > maxY || c.x > maxX) return false;
      const text = n.text.replace(/\s/g, "");
      if (!text || text.length > 6) return false;
      return TOP_BACK_BUTTON_LABELS.some(
        (label) => text === label || text.toLowerCase() === label.toLowerCase(),
      );
    }) ?? null
  );
}

/**
 * 估算页面顶部左上角返回箭头坐标（用于禁用 iOS 边缘侧滑且只有图标箭头、无「返回」文字的 H5 活动页，如走路赚元宝）。
 * 若顶部居中存在页头标题节点，则对齐标题同一水平线的左侧返回位；否则回退到标准导航栏左上角比例位。
 */
export function computeHeaderBackPoint(snap: PageSnapshot): { x: number; y: number } {
  const minY = snap.height * 0.035;
  const maxY = snap.height * 0.12;
  const minX = snap.width * 0.25;
  const maxX = snap.width * 0.75;
  const heading = snap.nodes
    .filter((n) => {
      const c = nodeCenter(n);
      const text = n.text.trim();
      return text.length >= 2 && text.length <= 18 && c.y >= minY && c.y <= maxY && c.x >= minX && c.x <= maxX;
    })
    .sort((a, b) => nodeCenter(a).y - nodeCenter(b).y)[0];
  if (heading) {
    const leftX = Math.max(Math.round(snap.width * 0.055), Math.round(heading.bounds[0] - snap.width * 0.2));
    return { x: leftX, y: Math.round(nodeCenter(heading).y) };
  }
  return { x: Math.round(snap.width * 0.065), y: Math.round(snap.height * 0.072) };
}

/** 主动退出时若弹出挽留确认框，点击确认离开按钮。 */
export async function tryConfirmLeaveDialog<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  reason: string,
): Promise<boolean> {
  const quit = findLeaveConfirmQuit(snap);
  if (!quit) return false;
  return await tapNode(ctx, quit, `${reason}（确认离开挽留弹窗）`);
}

/** 边缘侧滑未推进页面时，尝试点击顶部左上角返回按钮/返回箭头区域。 */
export async function tryTapHeaderBackButton<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  reason: string,
): Promise<boolean> {
  const backBtn = findTopLeftBackButton(snap);
  if (backBtn) {
    return await tapNode(ctx, backBtn, `${reason}（侧滑未退，点击顶部返回按钮）`);
  }
  const pt = computeHeaderBackPoint(snap);
  return await tapPoint(ctx, pt.x, pt.y, `${reason}（侧滑未退，点击页头左上角返回区）`);
}

export interface BackUntilOptions {
  maxBacks?: number;
  settleFrames?: number;
  intervalMs?: number;
  skipEntryProbe?: boolean;
  /** 连续多少次返回后指纹不变即判"退不动了"（默认 2）。 */
  stallLimit?: number;
}

export interface BackUntilResult {
  snap: PageSnapshot;
  /** 是否命中目标态。 */
  reached: boolean;
  stopped: "reached" | "stalled" | "limit" | "aborted";
  backs: number;
}

/**
 * 逐层返回，直到命中 isTarget 或"返回不再推进页面"就停止。
 *
 * 真机常见问题（打工面板连退 12 层）：任务执行器拿 goBack 当归位手段，但面板在
 * 导航路径深处（元宝中心→打工主页→面板），goBack 只会越退越远；退到首页 tab 后
 * goBack 已退不动（指纹连续不变），却还在按次数硬退，一路刷屏到超时。
 *
 * 本原语统一给所有"返回循环"加三道保险：
 * 1. 每次返回后用 pollUntil 等动画落定，命中目标立即停；
 * 2. 若返回触发挽留确认弹窗（残忍离开/确认离开），确认离开；若系统侧滑未推进页面
 *    （常见于 iOS 禁用边缘侧滑的 H5 活动页，如走路赚元宝），回退点击顶部左上角返回区；
 * 3. 页面指纹连续 stallLimit 次不变 → 判定"已到根页面/返回失效"，停止，
 *    把归位交给主循环的 ensureHome（它沿 route 重新推进，必要时冷启动恢复）。
 *
 * 注意：isTarget 应是"这一层返回能到达的近态"（宿主页 / 集花页），
 * 不是导航路径深处的最终页；退不达标就如实停止，绝不在根页面重复循环。
 */
export async function backUntil<T extends BaseParams>(
  ctx: ScriptContext<T>,
  isTarget: (snap: PageSnapshot) => boolean,
  reason: string,
  options: BackUntilOptions = {},
): Promise<BackUntilResult> {
  const maxBacks = options.maxBacks ?? 5;
  const settleFrames = options.settleFrames ?? 6;
  const intervalMs = options.intervalMs ?? 500;
  const stallLimit = options.stallLimit ?? 2;

  let snap = await readFrame(ctx);
  if (isTarget(snap)) return { snap, reached: true, stopped: "reached", backs: 0 };
  // 入口探测 2 帧：区分"过渡态马上落定到目标"与"稳定停在二级页"。
  // 调用方明确任务结束时停在二级页时传 skipEntryProbe，省掉这 2 帧。
  if (!options.skipEntryProbe) {
    const entryProbe = await pollUntil(ctx, isTarget, { intervalMs, maxFrames: 2 });
    if (entryProbe.matched) return { snap: entryProbe.snap, reached: true, stopped: "reached", backs: 0 };
    snap = entryProbe.snap;
  }

  let stagnant = 0;
  let lastFp = pageFingerprint(snap);
  let headerFallbackUsedForFp: string | null = null;
  let backs = 0;
  for (; backs < maxBacks && !ctx.signal.aborted; backs += 1) {
    // 当前帧已停在离开挽留弹窗时直接确认离开，无需再发一次系统返回
    if (await tryConfirmLeaveDialog(ctx, snap, reason)) {
      const confirmProbe = await pollUntil(ctx, isTarget, { intervalMs, maxFrames: settleFrames });
      if (confirmProbe.matched) {
        return { snap: confirmProbe.snap, reached: true, stopped: "reached", backs: backs + 1 };
      }
      snap = confirmProbe.snap;
      const fpAfterConfirm = pageFingerprint(snap);
      stagnant = fpAfterConfirm === lastFp ? stagnant + 1 : 0;
      lastFp = fpAfterConfirm;
      if (stagnant >= stallLimit) {
        return { snap, reached: false, stopped: "stalled", backs: backs + 1 };
      }
      continue;
    }

    await goBack(ctx, reason);
    let probe = await pollUntil(ctx, isTarget, { intervalMs, maxFrames: settleFrames });
    if (probe.matched) return { snap: probe.snap, reached: true, stopped: "reached", backs: backs + 1 };

    // 返回触发挽留确认弹窗（如直播间/活动页退出时的「残忍离开」/「确认离开」）
    if (await tryConfirmLeaveDialog(ctx, probe.snap, reason)) {
      probe = await pollUntil(ctx, isTarget, { intervalMs, maxFrames: settleFrames });
      if (probe.matched) return { snap: probe.snap, reached: true, stopped: "reached", backs: backs + 1 };
    }

    let fp = pageFingerprint(probe.snap);
    // iOS 禁用边缘侧滑的 H5 页（如走路赚元宝）：侧滑未改变页面时，同一画面回退点一次页头左上角返回区
    if (fp === lastFp && headerFallbackUsedForFp !== fp) {
      headerFallbackUsedForFp = fp;
      await tryTapHeaderBackButton(ctx, probe.snap, reason);
      probe = await pollUntil(ctx, isTarget, { intervalMs, maxFrames: settleFrames });
      if (probe.matched) return { snap: probe.snap, reached: true, stopped: "reached", backs: backs + 1 };
      if (await tryConfirmLeaveDialog(ctx, probe.snap, reason)) {
        probe = await pollUntil(ctx, isTarget, { intervalMs, maxFrames: settleFrames });
        if (probe.matched) return { snap: probe.snap, reached: true, stopped: "reached", backs: backs + 1 };
      }
      fp = pageFingerprint(probe.snap);
    }

    if (fp === lastFp) {
      stagnant += 1;
      if (stagnant >= stallLimit) {
        ctx.log.decide("返回没有推进页面，停止继续退", `连续 ${stagnant} 次返回后页面指纹不变（已到根页面或跳转失效），交给归位重新导航`);
        return { snap: probe.snap, reached: false, stopped: "stalled", backs: backs + 1 };
      }
    } else {
      stagnant = 0;
      headerFallbackUsedForFp = null;
    }
    lastFp = fp;
    snap = probe.snap;
  }
  return { snap, reached: false, stopped: ctx.signal.aborted ? "aborted" : "limit", backs };
}

/**
 * 任务收尾回宿主页：复用 backUntil 的落定等待 + 停滞保护。
 */
export async function returnToHome<T extends BaseParams>(
  ctx: ScriptContext<T>,
  isHome: (snap: PageSnapshot) => boolean,
  reason: string,
  options: BackUntilOptions = {},
): Promise<PageSnapshot> {
  return (await backUntil(ctx, isHome, reason, options)).snap;
}

/**
 * 点击入口后等待页面离开原页。
 * 活动页是图片 + 动画，淡入要 2~4 秒；点击后立即判页会把"尚未跳转"误判成"未进入"。
 */
export async function waitUntilLeftPage<T extends BaseParams>(
  ctx: ScriptContext<T>,
  isStillHere: (snap: PageSnapshot) => boolean,
  options: { checks?: number; intervalMs?: number } = {},
): Promise<PageSnapshot> {
  const checks = options.checks ?? 4;
  const intervalMs = options.intervalMs ?? 1200;
  let snap = await readFrame(ctx);
  if (ctx.params.dryRun) return snap;
  for (let i = 0; i < checks && isStillHere(snap); i += 1) {
    if (ctx.signal.aborted) break;
    snap = await settle(ctx, intervalMs);
  }
  return snap;
}

export function summarizeFrame(snap: PageSnapshot): Record<string, unknown> {
  return {
    package: snap.packageName,
    source: snap.source,
    nodeCount: snap.nodes.length,
    texts: snap.nodes.slice(0, 30).map((n) => n.text),
  };
}
