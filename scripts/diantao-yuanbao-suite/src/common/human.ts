/**
 * 脚本层拟人化手势与节奏生成。
 *
 * 原则：
 * 1. 按页面场景划分严格的安全滑动区（商品流 / 短视频 / 双列空隙 / 商城体力卡），
 *    避免随机偏移点到商品卡、底部 banner 或顶部搜索栏；
 * 2. 每次运行生成一份「单次会话习惯画像」（偏左/偏右、偏快/偏慢），
 *    同一次任务内的手势围绕该习惯自然波动，比纯均匀随机更像真人；
 * 3. 间隔采用三角分布 + 低概率停顿（模拟看商品），打破固定周期节拍。
 */

export type Rng = () => number;

export type SwipeProfileKind = "browse" | "video" | "gap" | "mall";

export interface SwipeBoundsConfig {
  /** 起点 X 比例区间 */
  xRange: readonly [number, number];
  /** 终点 X 相对起点的最大横向漂移比例（模拟拇指自然微斜） */
  xDriftMax: number;
  /** 终点 X 的硬性安全边界 */
  xClamp: readonly [number, number];
  /** 起点 Y 比例区间（屏幕下部） */
  y1Range: readonly [number, number];
  /** 终点 Y 比例区间（屏幕上部） */
  y2Range: readonly [number, number];
  /** 最小与最大滑动距离（占屏高比例） */
  distRange: readonly [number, number];
  /** 单次滑动时长区间（秒） */
  durationRange: readonly [number, number];
  /** 习惯手横向偏移的权重（0 表示忽略习惯手，如双列中间空隙） */
  handBiasWeight: number;
}

/** 四类业务场景的真机安全滑动区。 */
export const SWIPE_PROFILES: Readonly<Record<SwipeProfileKind, SwipeBoundsConfig>> = {
  // 通用商品流 / 浏览任务：避开顶部搜索栏与底部 Tab，单向上滑
  browse: {
    xRange: [0.38, 0.66],
    xDriftMax: 0.045,
    xClamp: [0.32, 0.72],
    y1Range: [0.70, 0.82],
    y2Range: [0.20, 0.36],
    distRange: [0.36, 0.58],
    durationRange: [0.50, 0.88],
    handBiasWeight: 1,
  },
  // 短视频 / 直播间切页：需保留抬手 fling 速度，时长略短
  video: {
    xRange: [0.38, 0.66],
    xDriftMax: 0.05,
    xClamp: [0.32, 0.72],
    y1Range: [0.68, 0.80],
    y2Range: [0.20, 0.35],
    distRange: [0.36, 0.56],
    durationRange: [0.36, 0.58],
    handBiasWeight: 1,
  },
  // 双列商品中间空隙（集花 / 逛详情）：X 严格锁在中缝窄带，绝不滑到卡片上
  gap: {
    xRange: [0.485, 0.515],
    xDriftMax: 0.01,
    xClamp: [0.48, 0.52],
    y1Range: [0.71, 0.82],
    y2Range: [0.22, 0.35],
    distRange: [0.38, 0.56],
    durationRange: [0.62, 0.92],
    handBiasWeight: 0,
  },
  // 元宝商城体力卡：严格避开底部 banner，只在商品流下部安全带滑动
  mall: {
    xRange: [0.40, 0.64],
    xDriftMax: 0.035,
    xClamp: [0.36, 0.68],
    y1Range: [0.79, 0.86],
    y2Range: [0.50, 0.60],
    distRange: [0.23, 0.33],
    durationRange: [0.28, 0.48],
    handBiasWeight: 0.6,
  },
};

export interface SessionGestureProfile {
  /** 习惯手横向偏置（正数偏右模拟右手单手，负数偏左） */
  xBias: number;
  /** 本次会话的手速倍率（0.88 ~ 1.12） */
  speedScale: number;
}

export interface PlannedSwipe {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  durationSec: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function randFloat(min: number, max: number, rng: Rng = Math.random): number {
  return min + (max - min) * rng();
}

/** 三角分布采样：集中在区间中段、两端偶发，比均匀分布更接近人的操作节奏。 */
function randTriangular(min: number, max: number, rng: Rng = Math.random): number {
  const t = (rng() + rng()) / 2;
  return min + (max - min) * t;
}

export function createSessionGestureProfile(rng: Rng = Math.random): SessionGestureProfile {
  // 75% 右手偏置（+0.02 ~ +0.09），25% 偏中/左手（-0.07 ~ +0.01）
  const rightHanded = rng() < 0.75;
  const xBias = rightHanded ? randFloat(0.02, 0.09, rng) : randFloat(-0.07, 0.01, rng);
  const speedScale = randFloat(0.88, 1.12, rng);
  return { xBias, speedScale };
}

/** 当前进程默认的会话习惯画像（每次脚本运行独立进程，自然形成一次运行一个习惯）。 */
const DEFAULT_PROFILE: SessionGestureProfile = createSessionGestureProfile();

export interface PlanSwipeOptions {
  /** 指定基准时长时围绕它做 ±18% 抖动；不传则使用场景默认时长区间。 */
  baseDurationSec?: number;
  profile?: SessionGestureProfile;
  rng?: Rng;
}

/**
 * 按指定安全区与习惯画像生成一次拟人化上滑手势。
 */
export function planSwipeGesture(
  width: number,
  height: number,
  kind: SwipeProfileKind,
  options: PlanSwipeOptions = {},
): PlannedSwipe {
  const cfg = SWIPE_PROFILES[kind];
  const rng = options.rng ?? Math.random;
  const profile = options.profile ?? DEFAULT_PROFILE;

  const [xMin, xMax] = cfg.xRange;
  const [xClampMin, xClampMax] = cfg.xClamp;
  const rawX1Ratio = randTriangular(xMin, xMax, rng) + profile.xBias * cfg.handBiasWeight;
  const x1Ratio = clamp(rawX1Ratio, xMin, xMax);
  const xDrift = randTriangular(-cfg.xDriftMax, cfg.xDriftMax, rng);
  const x2Ratio = clamp(x1Ratio + xDrift, xClampMin, xClampMax);

  const [y1Min, y1Max] = cfg.y1Range;
  const [y2Min, y2Max] = cfg.y2Range;
  const [distMin, distMax] = cfg.distRange;

  const y1Ratio = randTriangular(y1Min, y1Max, rng);
  const desiredDist = randTriangular(distMin, distMax, rng);
  const y2Ratio = clamp(y1Ratio - desiredDist, y2Min, y2Max);

  const [durMin, durMax] = cfg.durationRange;
  const rawDuration = options.baseDurationSec !== undefined
    ? options.baseDurationSec * randFloat(0.82, 1.18, rng) * profile.speedScale
    : randTriangular(durMin, durMax, rng) * profile.speedScale;
  const durationSec = Math.round(clamp(rawDuration, durMin * 0.85, durMax * 1.15) * 100) / 100;

  return {
    x1: Math.round(width * x1Ratio),
    y1: Math.round(height * y1Ratio),
    x2: Math.round(width * x2Ratio),
    y2: Math.round(height * y2Ratio),
    durationSec,
  };
}

export interface HumanDelayOptions {
  /** 低概率触发“停下来看一眼”的额外停顿概率（0~1，默认 0）。 */
  longPauseChance?: number;
  /** 触发额外停顿时的附加时长区间 [minMs, maxMs]。 */
  longPauseExtraMs?: readonly [number, number];
  rng?: Rng;
}

/**
 * 在 [minMs, maxMs] 时间段内采样下一次动作的随机等待时长（毫秒）。
 */
export function nextHumanDelayMs(
  minMs: number,
  maxMs: number,
  options: HumanDelayOptions = {},
): number {
  const rng = options.rng ?? Math.random;
  const lo = Math.max(0, Math.min(minMs, maxMs));
  const hi = Math.max(lo, Math.max(minMs, maxMs));
  let ms = randTriangular(lo, hi, rng);
  if (
    options.longPauseChance &&
    options.longPauseChance > 0 &&
    options.longPauseExtraMs &&
    rng() < options.longPauseChance
  ) {
    const [extraMin, extraMax] = options.longPauseExtraMs;
    ms += randFloat(extraMin, extraMax, rng);
  }
  return Math.round(ms);
}
