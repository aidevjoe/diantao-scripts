import type { PageSnapshot, TaskHome } from "./types.js";
import { isTargetApp } from "./config.js";
import { parseTasks } from "../features/sign-in/cards.js";
import {
  PAGE_ONLY_LABELS,
  PAGE_PAIR_LABELS,
  RIGHTS_ENTRY_LABELS,
  SIGN_IN_ENTRY_LABELS,
  SLEEP_ENTRY_LABELS,
  SLEEP_PAGE_LABELS,
  SLEEP_PAGE_TITLES,
  WORK_ENTRY_LABELS,
  WORK_PAGE_ONLY_LABELS,
  WORK_PAGE_TITLES,
  WORK_PANEL_ENTRY_LABELS,
  WORK_PANEL_LABELS,
  WALK_ENTRY_LABELS,
  WALK_PAGE_ONLY_LABELS,
  WALK_PAGE_TITLES,
  WALK_PANEL_ENTRY_LABELS,
  WALK_PANEL_LABELS,
  SHAKE_ENTRY_LABELS,
  SHAKE_PAGE_ONLY_LABELS,
  SHAKE_PAGE_TITLES,
  SHAKE_PANEL_ENTRY_LABELS,
  SHAKE_PANEL_LABELS,
  DRAMA_EARN_FLOAT_LABELS,
} from "../features/sign-in/words.js";
import { parseRightsTasks } from "../features/rights/cards.js";
import { ensureQuickTab } from "../features/rights/tabs.js";
import { parseSleepTasks } from "../features/sleep/cards.js";
import { parseWorkMainTasks, parseWorkPanelTasks } from "../features/work/cards.js";
import { parseWalkMainTasks, parseWalkPanelTasks } from "../features/walk/cards.js";
import { parseShakeMainTasks, parseShakePanelTasks } from "../features/shake/cards.js";
import { parseDramaTasks } from "../features/drama/cards.js";
import { findDiantaoBottomTab, findDramaEarnFloat, findDramaTopTab } from "../features/drama/nav.js";
import { inGoldCenter, isDiantaoHome, isDramaEarnPage, isDramaFeedPage, isRightsPage } from "./page-detect.js";

/** 元宝中心这一站：所有任务面的路径起点。 */
function goldCenterStop(label: string, entryLabels: readonly string[]): {
  label: string;
  isHere: (snap: PageSnapshot) => boolean;
  entryLabels: readonly string[];
  sweep: boolean;
} {
  return { label: "元宝中心", isHere: inGoldCenter, entryLabels, sweep: true };
}

/** 签到页判定：强锚点或弱组合，且不能只靠禁判词。 */
export function isSignInPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName)) return false;
  if (PAGE_ONLY_LABELS.some((label) => snap.has(label))) return true;
  return PAGE_PAIR_LABELS.some(([a, b]) => snap.has(a) && snap.has(b));
}

/** 签到赢元宝：元宝中心一点直达，任务卡贴底横排，归位后要轻滑一次让按钮露出来。 */
export const SIGN_IN_HOME: TaskHome = {
  id: "sign-in",
  label: "签到赢元宝",
  isHome: isSignInPage,
  route: [goldCenterStop("签到入口", SIGN_IN_ENTRY_LABELS)],
  parseTasks,
  nudgeOnEntry: true,
  carousel: true,
  // 任务卡是进页后异步加载的真机曾出现 frame 3 还在「正在加载中」、单帧 0 张卡就被判空停止
  // （run script-1796491555939）。与其他宿主页一样多读几帧确认，加载完成再定空。
  emptyProbeFrames: 8,
  // 随机任务池做完会轮换出同名新卡（如「浏览并收集3朵花」做完又变「去完成」），
  // 靠「去完成/已完成」按钮判完成态即可；按标题去重会误杀轮换新卡，报「没有可做的任务了」。
  dedupeByTitle: false,
};

/** 睡觉赚元宝：页面标题的「赚」字端侧 OCR 误识花样多，页面专属标记优先。 */
export function isSleepPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName)) return false;
  const marks = SLEEP_PAGE_LABELS.filter((label) => snap.has(label)).length;
  if (marks >= 2) return true;
  return SLEEP_PAGE_TITLES.some((t) => snap.has(t)) && marks >= 1;
}

/** 睡觉赚元宝：元宝中心一点直达，气泡在页面上方，一屏摆得下，不轻滑也不横滑。 */
export const SLEEP_HOME: TaskHome = {
  id: "sleep",
  label: "睡觉赚元宝",
  isHome: isSleepPage,
  route: [goldCenterStop("睡觉入口", SLEEP_ENTRY_LABELS)],
  parseTasks: parseSleepTasks,
  nudgeOnEntry: false,
  carousel: false,
  // 气泡标题 OCR 极不稳定（真机 5 帧里只读到 1 帧），空列表必须多帧复核再停止。
  emptyProbeFrames: 8,
  // 任务做完气泡即消失、进度角标是裸「0/1」读不出：不能按标题去重，
  // 否则做完刷新的同名直播卡会被误判已做过，卡还在却报「没有可做的任务了」。
  dedupeByTitle: false,
};

/** 打工主页判定：排除已展开的「得体力」面板，认专属标记或标题回退。 */
export function isWorkMainPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName) || isWorkPanelPage(snap)) return false;
  if (WORK_PAGE_ONLY_LABELS.some((label) => snap.has(label))) return true;
  return WORK_PAGE_TITLES.some((title) => snap.has(title)) && snap.has("连续签到");
}

/**「得体力」任务面板判定：主页也有「得体力」按钮，必须用面板专属标题。 */
export function isWorkPanelPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName)) return false;
  return WORK_PANEL_LABELS.some((label) => snap.has(label));
}

/**
 * 打工主页：元宝中心 → 打工赚元宝 → 打工主页。
 * 主页上有两类任务：右上角商城体力卡（按位置认）+ 底部滑动浏览浮泡。
 * 任务卡竖排但首屏就是全部，不横滑、不多帧翻找（避免滚动导致坐标过期点空）。
 */
export const WORK_MAIN_HOME: TaskHome = {
  id: "work-main",
  label: "打工赚元宝主页",
  isHome: isWorkMainPage,
  route: [goldCenterStop("打工入口", WORK_ENTRY_LABELS)],
  parseTasks: parseWorkMainTasks,
  nudgeOnEntry: false,
  carousel: false,
  emptyProbeFrames: 6,
};

/**
 * 打工任务面板：元宝中心 → 打工赚元宝 → 得体力 →「做任务赚体力」面板。
 * 两站路径，由导航引擎逐站推进；面板里是竖排任务卡（看视频/看直播/集花）。
 */
export const WORK_PANEL_HOME: TaskHome = {
  id: "work-panel",
  label: "得体力任务面板",
  isHome: isWorkPanelPage,
  route: [
    goldCenterStop("打工入口", WORK_ENTRY_LABELS),
    { label: "打工主页", isHere: isWorkMainPage, entryLabels: WORK_PANEL_ENTRY_LABELS },
  ],
  parseTasks: parseWorkPanelTasks,
  nudgeOnEntry: false,
  carousel: false,
  // 看直播/集花卡做完回面板后刷新明显慢于签到页（真机 35179→35182 立即判空，
  // 但直播是 2/15、刷新后应变 3/15 继续做）。4 帧(约3s)不够，放宽到 10 帧等卡回来。
  emptyProbeFrames: 10,
};

/**
 * 领元宝兑权益：元宝中心一点直达，顶部三 tab 中只有「快速领」有任务列表。
 * 进页偶尔落在「签到领」，归位后由 prepare 切回快速领；不点「查看更多」，
 * 当前可见任务做完后续任务会自动顶上来。
 */
export const RIGHTS_HOME: TaskHome = {
  id: "rights",
  label: "领元宝兑权益",
  isHome: isRightsPage,
  route: [goldCenterStop("领元宝兑权益入口", RIGHTS_ENTRY_LABELS)],
  parseTasks: parseRightsTasks,
  prepare: ensureQuickTab,
  nudgeOnEntry: false,
  carousel: false,
  emptyProbeFrames: 4,
};

/**
 * 看短剧赚元宝：点淘首页 → 顶部「短剧」tab → 右侧「赚元宝」浮标 → 任务面板。
 * 不经过元宝中心，直接从底部「点淘」tab 进首页切短剧；面板内任务竖排展示，无需横滑。
 */
export const DRAMA_HOME: TaskHome = {
  id: "drama",
  label: "看短剧赚元宝",
  rootTab: "点淘",
  isHome: isDramaEarnPage,
  route: [
    {
      label: "底部导航（切回点淘首页）",
      isHere: (snap) =>
        isTargetApp(snap.packageName) &&
        !isDramaEarnPage(snap) &&
        findDiantaoBottomTab(snap) !== null,
      entryLabels: ["点淘"],
      findEntry: findDiantaoBottomTab,
    },
    {
      label: "点淘首页（切到短剧 tab）",
      isHere: (snap) =>
        !isDramaEarnPage(snap) && isDiantaoHome(snap) && findDramaEarnFloat(snap) === null,
      entryLabels: ["短剧"],
      findEntry: findDramaTopTab,
    },
    {
      label: "短剧页（打开赚元宝面板）",
      isHere: (snap) =>
        !isDramaEarnPage(snap) &&
        (isDramaFeedPage(snap) || isDiantaoHome(snap)) &&
        findDramaEarnFloat(snap) !== null,
      entryLabels: DRAMA_EARN_FLOAT_LABELS,
      findEntry: findDramaEarnFloat,
    },
  ],
  parseTasks: parseDramaTasks,
  nudgeOnEntry: false,
  carousel: false,
  // 真机 2026-12-17 平板：短剧面板竖排任务卡，一屏只露出前两张，
  // 下面还有「看精彩内容30秒」等卡；不开竖滑会直接判空、executed 0。
  verticalScroll: true,
  emptyProbeFrames: 6,
  // 本页任务做完卡片即从面板消失（或被随机池换新卡），与睡觉气泡同类：
  // 完成态靠「卡片消失/按钮文案/领奖浮泡」判定，已完成卡本就不会被解析成任务。
  // 整页禁用标题去重，避免做完轮换出的同名新卡（浏览精选推荐60秒、看直播等）被误杀成没任务。
  // 带进度角标的任务靠 isProgressDone 判完成，不受此开关影响。
  dedupeByTitle: false,
};

/** 走路赚元宝主页判定：排除已展开的「做任务赚步数」面板，认主页专属标记或标题+出发。 */
export function isWalkMainPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName) || isWalkPanelPage(snap)) return false;
  if (WALK_PAGE_ONLY_LABELS.some((label) => snap.has(label))) return true;
  return WALK_PAGE_TITLES.some((title) => snap.has(title)) && snap.has("出发");
}

/** 「做任务赚步数」面板判定：认面板专属标题。 */
export function isWalkPanelPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName)) return false;
  return WALK_PANEL_LABELS.some((label) => snap.has(label));
}

/** 走路赚元宝主页：元宝中心 → 走路赚元宝 → 底部滑动浏览浮泡。 */
export const WALK_MAIN_HOME: TaskHome = {
  id: "walk-main",
  label: "走路赚元宝主页",
  isHome: isWalkMainPage,
  route: [goldCenterStop("走路入口", WALK_ENTRY_LABELS)],
  parseTasks: parseWalkMainTasks,
  nudgeOnEntry: false,
  carousel: false,
  emptyProbeFrames: 6,
};

/** 走路任务面板：元宝中心 → 走路赚元宝 → 赚步数 → 「做任务赚步数」面板。 */
export const WALK_PANEL_HOME: TaskHome = {
  id: "walk-panel",
  label: "做任务赚步数面板",
  isHome: isWalkPanelPage,
  route: [
    goldCenterStop("走路入口", WALK_ENTRY_LABELS),
    { label: "走路主页", isHere: isWalkMainPage, entryLabels: WALK_PANEL_ENTRY_LABELS },
  ],
  parseTasks: parseWalkPanelTasks,
  nudgeOnEntry: false,
  carousel: false,
  verticalScroll: true,
  emptyProbeFrames: 8,
};

/** 摇一摇赚元宝主页判定：排除已展开的「做任务赚次数」面板，认主页专属标记或标题+剩余次数。 */
export function isShakeMainPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName) || isShakePanelPage(snap)) return false;
  if (SHAKE_PAGE_ONLY_LABELS.some((label) => snap.has(label))) return true;
  return SHAKE_PAGE_TITLES.some((title) => snap.has(title)) && snap.has("剩余次数");
}

/** 「做任务赚次数」面板判定：认面板专属标题。 */
export function isShakePanelPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName)) return false;
  return SHAKE_PANEL_LABELS.some((label) => snap.has(label));
}

/** 摇一摇赚元宝主页：元宝中心 → 摇一摇赚元宝 → 底部滑动浏览浮泡。 */
export const SHAKE_MAIN_HOME: TaskHome = {
  id: "shake-main",
  label: "摇一摇赚元宝主页",
  isHome: isShakeMainPage,
  route: [goldCenterStop("摇一摇入口", SHAKE_ENTRY_LABELS)],
  parseTasks: parseShakeMainTasks,
  nudgeOnEntry: false,
  carousel: false,
  emptyProbeFrames: 6,
};

/** 摇一摇任务面板：元宝中心 → 摇一摇赚元宝 → 赚次数 → 「做任务赚次数」面板。 */
export const SHAKE_PANEL_HOME: TaskHome = {
  id: "shake-panel",
  label: "做任务赚次数面板",
  isHome: isShakePanelPage,
  route: [
    goldCenterStop("摇一摇入口", SHAKE_ENTRY_LABELS),
    { label: "摇一摇主页", isHere: isShakeMainPage, entryLabels: SHAKE_PANEL_ENTRY_LABELS },
  ],
  parseTasks: parseShakePanelTasks,
  nudgeOnEntry: false,
  carousel: false,
  verticalScroll: true,
  emptyProbeFrames: 8,
};

/** 所有任务面，供归位入口按 id 查找。 */
export const HOMES: ReadonlyArray<TaskHome> = [
  SIGN_IN_HOME,
  SLEEP_HOME,
  WORK_MAIN_HOME,
  WORK_PANEL_HOME,
  RIGHTS_HOME,
  DRAMA_HOME,
  WALK_MAIN_HOME,
  WALK_PANEL_HOME,
  SHAKE_MAIN_HOME,
  SHAKE_PANEL_HOME,
];

export function findHome(id: string): TaskHome | null {
  return HOMES.find((home) => home.id === id) ?? null;
}
