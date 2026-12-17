import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot } from "../../common/types.js";
import { cleanNodeText, nodeX, nodeY } from "../../common/matcher.js";
import { DRAMA_EARN_FLOAT_LABELS } from "../sign-in/words.js";

/** 顶部 tab 栏位于屏幕最上方 14% 区域（真机 1080x2348 时 y≈180）。 */
const TOP_TAB_MAX_Y_RATIO = 0.14;
/** 短剧页右侧「赚元宝」悬浮图标位于右侧 28% 宽度、屏高 18%~60% 区间（真机 x≈978, y≈756）。 */
const EARN_FLOAT_MIN_X_RATIO = 0.72;
const EARN_FLOAT_MIN_Y_RATIO = 0.18;
const EARN_FLOAT_MAX_Y_RATIO = 0.6;
const OTHER_BOTTOM_TABS = ["消息", "购物车", "我的"] as const;

/**
 * 定位点淘首页顶部「短剧」tab。
 * 独立节点直接返回；合并节点按「短剧」在字符串中的字符中心比例估算 x 坐标。
 */
export function findDramaTopTab(snap: PageSnapshot): ScreenNode | null {
  const topNodes = snap.nodes.filter((n) => nodeY(n) <= snap.height * TOP_TAB_MAX_Y_RATIO);

  const exact = topNodes.find((n) => cleanNodeText(n) === "短剧");
  if (exact) return exact;

  const merged = topNodes.find((n) => n.text.includes("短剧"));
  if (!merged) return null;

  const compact = cleanNodeText(merged);
  const idx = compact.indexOf("短剧");
  if (idx < 0 || compact.length === 0) return merged;

  const [left, top, right, bottom] = merged.bounds;
  const centerRatio = (idx + 1) / compact.length;
  const x = Math.round(left + (right - left) * centerRatio);
  const y = Math.round((top + bottom) / 2);
  return {
    ...merged,
    text: "短剧",
    center: { x, y },
  };
}

/**
 * 定位点淘首页顶部频道 tab（归位时常用「推荐」切回信息流）。
 * 真机 2026-12-17：OCR 常把整条频道栏并成一个节点「关注直播推荐短剧视频」，
 * 精确等于「推荐」永远找不到；合并节点按字符中心比例估算 x（同 findDramaTopTab）。
 */
export function findHomeTopTab(snap: PageSnapshot, label: string): ScreenNode | null {
  const topNodes = snap.nodes.filter((n) => nodeY(n) <= snap.height * TOP_TAB_MAX_Y_RATIO);

  const exact = topNodes.find((n) => cleanNodeText(n) === label);
  if (exact) return exact;

  const merged = topNodes.find((n) => cleanNodeText(n).includes(label));
  if (!merged) return null;

  const compact = cleanNodeText(merged);
  const idx = compact.indexOf(label);
  if (idx < 0 || compact.length === 0) return merged;

  const [left, top, right, bottom] = merged.bounds;
  const centerRatio = (idx + label.length / 2) / compact.length;
  const x = Math.round(left + (right - left) * centerRatio);
  const y = Math.round((top + bottom) / 2);
  return {
    ...merged,
    text: label,
    center: { x, y },
  };
}

/**
 * 定位短剧页右侧「赚元宝」悬浮入口。
 */
export function findDramaEarnFloat(snap: PageSnapshot): ScreenNode | null {
  return (
    snap.nodes.find((n) => {
      const text = cleanNodeText(n);
      if (!text || text.length > 6) return false;
      if (!DRAMA_EARN_FLOAT_LABELS.some((label) => text.includes(label))) return false;
      const x = nodeX(n);
      const y = nodeY(n);
      return (
        x >= snap.width * EARN_FLOAT_MIN_X_RATIO &&
        y >= snap.height * EARN_FLOAT_MIN_Y_RATIO &&
        y <= snap.height * EARN_FLOAT_MAX_Y_RATIO
      );
    }) ?? null
  );
}

/**
 * 定位底部导航栏左下角「点淘」tab（仅在停留在「我的/消息/购物车」等根 tab 时出现）。
 */
export function findDiantaoBottomTab(snap: PageSnapshot): ScreenNode | null {
  const minY = snap.height * 0.9;
  const hasSiblingTab = OTHER_BOTTOM_TABS.some((tab) =>
    snap.nodes.some((n) => cleanNodeText(n) === tab && nodeY(n) >= minY),
  );
  if (!hasSiblingTab) return null;

  return (
    snap.nodes.find((n) => {
      const clean = cleanNodeText(n);
      return (
        clean.includes("点淘") &&
        clean.length <= 3 &&
        nodeY(n) >= minY &&
        nodeX(n) <= snap.width * 0.28
      );
    }) ?? null
  );
}
