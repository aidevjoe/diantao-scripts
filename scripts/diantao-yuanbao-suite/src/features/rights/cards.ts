import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot, TaskSpec } from "../../common/types.js";
import { CJK_RE, classifyTask, stableTitle, titleProgress } from "../../common/classifier.js";
import { cleanNodeText, nodeY } from "../../common/matcher.js";
import { findBottomInlineBrowse } from "../../common/panel-cards.js";
import { isQuickTabActive } from "./tabs.js";

/**
 * 快速领任务只在页头卡片区（真机 1080x2348 时 y≈480~660）。
 * 限制纵向范围，避免误把「查看更多」bottom sheet 的卡片当成当前可见任务。
 */
const ROW_TOP_RATIO = 0.15;
const ROW_BOTTOM_RATIO = 0.34;
const ROW_Y_TOLERANCE = 42;
const TITLE_MAX_DX = 800;

function inQuickList(node: ScreenNode, snap: PageSnapshot): boolean {
  const y = nodeY(node);
  return y >= snap.height * ROW_TOP_RATIO && y <= snap.height * ROW_BOTTOM_RATIO;
}

/** 从「去完成」按钮向左同行找标题；奖励 +N、进度角标都不当标题。 */
function findRowTitle(snap: PageSnapshot, button: ScreenNode): ScreenNode | null {
  let best: { dx: number; node: ScreenNode } | null = null;
  for (const node of snap.nodes) {
    if (node === button || !inQuickList(node, snap)) continue;
    const text = cleanNodeText(node);
    if (!text || text.length > 28 || !CJK_RE.test(text)) continue;
    if (/^[+＋]/.test(text)) continue;
    if (/^\d+([.]\d+)?$/.test(text)) continue;
    if (/^\d+([.]\d+)?\s*(元宝|金币|步数|元)/.test(text)) continue;
    if (/去完成|已完成|查看更多|最高|明天领/.test(text)) continue;
    if (Math.abs(nodeY(node) - nodeY(button)) > ROW_Y_TOLERANCE) continue;
    const dx = button.center.x - node.center.x;
    if (dx <= 0 || dx > TITLE_MAX_DX) continue;
    const known = classifyTask(stableTitle(text)).kind !== "manual";
    const score = (known ? 0 : 10000) + dx;
    if (!best || score < best.dx) best = { dx: score, node };
  }
  return best?.node ?? null;
}

/**
 * 解析「领元宝兑权益」快速领 tab 当前可见任务。
 * 不点「查看更多」：做完当前可见任务后，后续任务会自动顶上来。
 */
export function parseRightsTasks(snap: PageSnapshot): TaskSpec[] {
  if (!isQuickTabActive(snap)) return [];
  const tasks: TaskSpec[] = [];
  const seen = new Set<string>();

  const buttons = snap.nodes
    .filter((n) => cleanNodeText(n).includes("去完成") && inQuickList(n, snap))
    .sort((a, b) => nodeY(a) - nodeY(b) || a.center.x - b.center.x);

  for (const button of buttons) {
    const titleNode = findRowTitle(snap, button);
    if (!titleNode) continue;
    const title = cleanNodeText(titleNode);
    const stable = stableTitle(title);
    const key = `rights|${stable}|${Math.round(nodeY(titleNode))}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const classified = classifyTask(stable);
    const progress = titleProgress(title);
    tasks.push({
      key,
      title,
      titleNode,
      action: button,
      kind: classified.kind,
      seconds: classified.seconds,
      progress: progress?.[0],
      progressTotal: progress?.[1],
      skipReason: classified.reason,
      needsClick: true,
    });
  }

  const inline = findBottomInlineBrowse(snap, "rights");
  if (inline && !tasks.some((t) => t.kind === "browse" && stableTitle(t.title) === stableTitle(inline.title))) {
    tasks.push(inline);
  }
  return tasks;
}
