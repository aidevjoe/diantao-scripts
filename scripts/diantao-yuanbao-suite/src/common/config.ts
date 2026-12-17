/**
 * 点淘应用标识。
 * Android 包名与 iOS Bundle ID 相同（均为 com.taobao.live），
 * 因此两端共用同一个应用标识。
 */
export const APP_PACKAGE = "com.taobao.live";
export const IOS_BUNDLE_ID = "com.taobao.live";
/** 目标应用标识集合：判页时用它，避免把双端差异散落在业务代码里。 */
export const TARGET_APP_IDS: readonly string[] = [APP_PACKAGE, IOS_BUNDLE_ID];
export function isTargetApp(packageName: string | undefined | null): boolean {
  return Boolean(packageName && TARGET_APP_IDS.includes(packageName));
}

/** 归位相关上限 */
export const NAV_MAX_ROUNDS = 4;
export const NAV_UP_LIMIT = 5;
export const NAV_DOWN_LIMIT = 10;
export const NAV_CLICK_TOLERANCE = 40;

/** 任务执行通用上限 */
export const TASK_WALL_LIMIT_MS = 180_000;
export const REWARD_MODAL_LIMIT_MS = 40_000;
export const MAX_FRAMES_PER_LOOP = 240;
/** 任务卡横向发现：首屏只显示部分卡，做完无新卡时横滑任务卡行找后面的卡。 */
export const CARD_CAROUSEL_MAX_SWIPES = 8;
export const CARD_CAROUSEL_SWIPE_MS = 500;

/**
 * 页面切换等待：点任务卡标题后进二级页的淡入等待。
 * 每次 settle = sleep + 一次真机读屏（约 1s），所以 checks 比 sleep 时长更影响总耗时。
 * 3 次 × (800ms + 读屏) 足够覆盖点淘 2~3s 的淡入，比原先 4×1200ms 省约 2~3s/次。
 */
export const PAGE_TRANSITION_CHECKS = 3;
export const PAGE_TRANSITION_INTERVAL_MS = 800;
/** 归位时确认已在签到页的稳定检查：已在签到页时 tryDirectTarget 首帧即返回，不触发这里。 */
export const NAV_STABLE_CHECKS = 2;
export const NAV_STABLE_INTERVAL_MS = 800;

/** 视频任务：在区间内随机触发切换下一条，避免固定周期 */
export const VIDEO_SWIPE_MIN_MS = 5000;
export const VIDEO_SWIPE_MAX_MS = 8500;

/** 直播任务 */
export const LIVE_POPUP_MAX_TAPS = 3;
export const LIVE_GRACE_MS = 15_000;
/** 上滑减时被弹窗吃掉后，释放消费标记并至少等这么久再重试，避免连续盲滑。 */
export const LIVE_SWIPE_RETRY_COOLDOWN_MS = 2_000;
/** 减时意图最多重试次数：提示显示时长固定会消失，弹窗反复阻塞时不能无限重试。 */
export const LIVE_SWIPE_MAX_RETRIES = 4;

/** 浏览任务：每次滑动在时间段内随机触发，并偶发短暂驻足模拟浏览 */
export const BROWSE_SWIPE_MIN_MS = 650;
export const BROWSE_SWIPE_MAX_MS = 2200;
export const BROWSE_LONG_PAUSE_CHANCE = 0.12;
export const BROWSE_LONG_PAUSE_EXTRA_MS: readonly [number, number] = [600, 1300];
export const BROWSE_MAX_ROUNDS = 14;
/** 浏览预算下限：无角标时也给足时间；有角标时按剩余档位放大。墙上时间只是安全阀，完成以页面读数为准。 */
export const BROWSE_WATCH_BUDGET_MS = 100_000;
export const BROWSE_PER_ROUND_MS = 45_000;
/**
 * 浏览任务专用墙上时间上限。通用 TASK_WALL_LIMIT_MS=180s 对 6 轮浏览不够：
 * 真机每轮 30~40s，6 轮要约 200s。打工页标题角标常被 OCR 读成「0品/6)」，
 * PROGRESS_RE 匹配不到 → 初始预算退化成 100s 下限 → 做到 4/6 就达到时间预算并提前停止。
 * 循环里读到真实角标会动态放大预算，这里给足放大空间。
 */
export const BROWSE_WALL_LIMIT_MS = 320_000;
/**
 * 浏览任务帧数安全阀：端侧 OCR 对浮泡漏读频繁，每轮要花 3~4 次 settle 复核帧，
 * 6 轮下来帧数远超通用循环上限；这里单独放宽，让时间预算成为真正的停止条件。
 */
export const BROWSE_MAX_FRAMES = 600;
/** 进入浏览任务后浮泡渲染宽限帧数：连续这么多帧都未读取到浮泡说明已不在浏览流，不进行无效滑动。 */
export const BROWSE_START_GRACE_FRAMES = 3;
/**
 * 倒计时型浏览浮泡（无 x/6 角标）的"时间到"阈值：最后读到的剩余秒数 ≤ 此值，
 * 且浮泡随后未读取到，即判本轮完成。留 1 秒偏移容差（读屏有 2~3 秒延迟）。
 */
export const BROWSE_COUNTDOWN_END_SEC = 1;
/**
 * 倒计时 OCR 漏读判定：上一读数是两位数（>=10）却骤降到个位低位（<=5），
 * 说明十位被吞（真机 43→3、29→2）。这类读数不可信，不能写进 lastCountdown 当"到点"。
 * 注意不能用"降幅大"判定：真机 OCR 会连续几帧漏读浮泡，下一帧直接跳到真实值
 * （40→28→24 都是两位数、跨度大但完全正常）。判据必须看"是否掉进个位数"。
 */
export const BROWSE_MISREAD_HIGH_MIN = 10;
export const BROWSE_MISREAD_LOW_MAX = 5;

/** 打工页右上角元宝商城体力卡：每天 3 次机会，做到卡片 +N 浮字消失。 */
export const MALL_ENERGY_MAX_ROUNDS = 3;
/** 商城里「滑动浏览N秒」浮标：真机一次滑减 1~2 秒，10 秒约 9 次；24 次/40 秒上限回退。 */
export const MALL_ENERGY_MAX_SWIPES = 24;
export const MALL_ENERGY_WALL_MS = 40_000;
export const MALL_ENERGY_SWIPE_MIN_MS = 450;
export const MALL_ENERGY_SWIPE_MAX_MS = 1150;

/** 集花 / 逛商品详情等双列空隙上滑后的随机等待区间 */
export const GAP_SWIPE_MIN_MS = 650;
export const GAP_SWIPE_MAX_MS = 1350;

/** 集花任务 */
export const FLOWER_MAX_REENTRIES = 6;
export const FLOWER_MAX_SCROLLS = 30;
export const FLOWER_TARGET_DEFAULT = 3;

/** KV 键 */
export const KV_PREFIX = "diantao.signin-tasks";
