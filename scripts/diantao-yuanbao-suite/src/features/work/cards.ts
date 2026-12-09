import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot, TaskSpec } from "../../common/types.js";
import { CJK_RE } from "../../common/classifier.js";
import { cleanNodeText } from "../../common/matcher.js";
import {
  findBottomInlineBrowse,
  parseVerticalPanelTasks,
} from "../../common/panel-cards.js";
import { CARD_NOISE_RE } from "../sign-in/words.js";
import { findInlineBrowse } from "../sign-in/cards.js";

/** 右上角元宝商城体力卡的相对位置（真机 1080x2348）。 */
const MALL_CARD_RECT = { left: 0.45, top: 0.12, right: 0.84, bottom: 0.20 };
/** 卡片下方 ⚡+N 浮字的位置；没有 +N 说明体力领过了，卡片退化成普通商城广告。 */
const MALL_BONUS_RECT = { left: 0.49, top: 0.17, right: 0.70, bottom: 0.24 };
const MALL_BONUS_RE = /\+(\d{2,4})/;

function inRect(node: ScreenNode, snap: PageSnapshot, rect: typeof MALL_CARD_RECT): boolean {
  const { x, y } = node.center;
  return (
    x >= snap.width * rect.left && x <= snap.width * rect.right &&
    y >= snap.height * rect.top && y <= snap.height * rect.bottom
  );
}

/** 右上角元宝商城体力卡：按固定位置 + 下方 +N 浮字识别。 */
function findMallEnergyCard(snap: PageSnapshot): ScreenNode | null {
  const bonusNodes = snap.nodes
    .filter((n) => inRect(n, snap, MALL_BONUS_RECT))
    .sort((a, b) => a.bounds[1] - b.bounds[1] || a.bounds[0] - b.bounds[0]);
  const bonusText = bonusNodes.map((n) => cleanNodeText(n)).join("");
  if (!MALL_BONUS_RE.test(bonusText)) return null;

  return (
    snap.nodes.find((n) => {
      const text = cleanNodeText(n);
      if (!text || /^\d+$/.test(text) || /^\+/.test(text)) return false;
      if (text === "规则" || text.startsWith("LV")) return false;
      if (!CJK_RE.test(text)) return false;
      return inRect(n, snap, MALL_CARD_RECT);
    }) ?? null
  );
}

/** 兼容导出：底层实现已统一上提到 common/panel-cards.ts。 */
export function findWorkInlineBrowse(snap: PageSnapshot): TaskSpec | null {
  return findBottomInlineBrowse(snap, "work");
}

/** 解析打工主页任务：商城体力卡 + 底部滑动浏览浮泡。 */
export function parseWorkMainTasks(snap: PageSnapshot): TaskSpec[] {
  const tasks: TaskSpec[] = [];

  const mall = findMallEnergyCard(snap);
  if (mall) {
    tasks.push({
      key: "mall-energy|work",
      title: cleanNodeText(mall) || "元宝商城体力卡",
      titleNode: mall,
      kind: "mall-energy",
      seconds: 30,
      needsClick: true,
      once: true,
    });
  }

  const inline = findBottomInlineBrowse(snap, "work") ?? findInlineBrowse(snap);
  if (inline) tasks.push(inline);
  return tasks;
}

/** 解析「得体力」面板里的任务卡（复用通用竖排面板解析器）。 */
export function parseWorkPanelTasks(snap: PageSnapshot): TaskSpec[] {
  return parseVerticalPanelTasks(snap, {
    keyPrefix: "panel",
    bottomRatio: 1,
    titleMaxChars: 24,
    titleMaxDx: 700,
    isNoise: (text) => CARD_NOISE_RE.test(text),
  });
}
