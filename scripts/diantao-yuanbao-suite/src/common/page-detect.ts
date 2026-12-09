import type { PageSnapshot } from "./types.js";
import { isTargetApp } from "./config.js";
import { cleanNodeText, nodeY } from "./matcher.js";
import {
  CENTER_PAGE_LABELS,
  DRAMA_FEED_LABELS,
  DRAMA_PANEL_LABELS,
  DRAMA_PANEL_PAIR_LABELS,
  DRAMA_TOP_TABS,
  RIGHTS_PAGE_TITLES,
  RIGHTS_TABS,
  TASK_SURFACE_MARKERS,
} from "../features/sign-in/words.js";

/**
 * 真正站在元宝中心：认账户区/入口卡，不认直播间顶部 tab 和右下浮标。
 * 单独成文件，避免 home.ts 与 navigation.ts 互相引用形成循环依赖。
 */
export function inGoldCenter(snap: PageSnapshot): boolean {
  if (isMallPage(snap)) return false;
  if (TASK_SURFACE_MARKERS.some((label) => snap.has(label))) return false;
  return CENTER_PAGE_LABELS.some((label) => snap.has(label));
}

/**
 * 领元宝兑权益页：标题/页头 + 顶部三 tab 同时出现才算。
 * 元宝中心也有「领元宝兑权益」入口卡，单靠标题会把中心页误判成任务面。
 */
export function isRightsPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName)) return false;
  const hasTitle = RIGHTS_PAGE_TITLES.some((label) => snap.has(label));
  const tabHits = RIGHTS_TABS.filter((label) => snap.has(label)).length;
  if (tabHits >= 2) return true;
  return hasTitle && tabHits >= 1;
}

const MALL_TABS = ["精选", "全部", "日用", "食品", "生鲜", "玩具", "美妆"] as const;

export function isMallPage(snap: PageSnapshot): boolean {
  const hasMallHeader = snap.nodes.some((n) => {
    if (!n.text.includes("元宝商城")) return false;
    return nodeY(n) <= snap.height * 0.2;
  });
  if (!hasMallHeader) return false;

  const topTabs = MALL_TABS.filter((tab) =>
    snap.nodes.some((n) => n.text.includes(tab) && nodeY(n) <= snap.height * 0.25),
  );
  return topTabs.length >= 2;
}

/** 看短剧赚元宝底部任务面板判定。 */
export function isDramaEarnPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName)) return false;
  if (DRAMA_PANEL_LABELS.some((label) => snap.has(label))) return true;
  return DRAMA_PANEL_PAIR_LABELS.some(([a, b]) => snap.has(a) && snap.has(b));
}

/**
 * 点淘首页判定：顶部 tab 栏出现「短剧」且同时出现「关注/直播/推荐」之一。
 * 选中「点淘」底部 tab 时只显示红色图标没有文字，必须靠顶部 tab 栏识别首页。
 */
export function isDiantaoHome(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName)) return false;
  const topText = snap.nodes
    .filter((n) => nodeY(n) <= snap.height * 0.14)
    .map((n) => cleanNodeText(n))
    .join("");
  if (!topText.includes("短剧")) return false;
  const hits = DRAMA_TOP_TABS.filter((tab) => topText.includes(tab)).length;
  return hits >= 2;
}

/** 短剧内容流或全屏短剧播放页：不含面板本身，用于判断右侧「赚元宝」浮标是否属于短剧入口。 */
export function isDramaFeedPage(snap: PageSnapshot): boolean {
  if (!isTargetApp(snap.packageName) || isDramaEarnPage(snap)) return false;
  if (DRAMA_FEED_LABELS.some((label) => snap.has(label))) return true;
  return /第\d+集/.test(snap.text);
}
