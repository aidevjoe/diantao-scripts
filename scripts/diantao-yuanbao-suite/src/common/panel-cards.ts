import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot, TaskSpec } from "./types.js";
import {
  CJK_RE,
  classifyTask,
  stableTitle,
  titleProgress,
} from "./classifier.js";
import { cleanNodeText, nodeY } from "./matcher.js";
import { bubbleLines } from "../features/sign-in/browse-progress.js";
import {
  CARD_MAX_WIDTH,
  TASK_ACTION_LABELS,
  WORK_MALL_BROWSE_LABELS,
} from "../features/sign-in/words.js";

const PANEL_ROW_Y_TOLERANCE = 70;
const DONE_BUTTON_RE = /已完成|已领取|已领/;

export interface VerticalPanelOptions {
  /** 任务 key 前缀（如 "panel" / "walk-panel" / "shake-panel" / "drama"） */
  keyPrefix: string;
  /** 面板标题锚点（用于定位列表纵向上界）；不传则从 y=0 开始扫描 */
  headerText?: string;
  /** 命中 headerText 后向下偏移像素（默认 30） */
  headerOffset?: number;
  /** 未命中 headerText 时的列表上界比例（不传headerText时为 0） */
  defaultTopRatio?: number;
  /** 列表纵向下界比例（默认 0.97） */
  bottomRatio?: number;
  /** 标题最大字符数（默认 26） */
  titleMaxChars?: number;
  /** 标题与右侧按钮最大横向距离（默认 800） */
  titleMaxDx?: number;
  /** 噪声/副标题过滤函数；返回 true 表示跳过该节点 */
  isNoise(cleanText: string): boolean;
}

function resolveListTopY(snap: PageSnapshot, options: VerticalPanelOptions): number {
  if (!options.headerText) return 0;
  const header = snap.nodes.find((n) => cleanNodeText(n).includes(options.headerText!));
  if (header) return nodeY(header) + (options.headerOffset ?? 30);
  return snap.height * (options.defaultTopRatio ?? 0.3);
}

function inListBounds(node: ScreenNode, snap: PageSnapshot, topY: number, bottomRatio: number): boolean {
  const y = nodeY(node);
  return y >= topY && y <= snap.height * bottomRatio;
}

function isCandidateTitle(
  node: ScreenNode,
  clean: string,
  options: VerticalPanelOptions,
): boolean {
  const maxChars = options.titleMaxChars ?? 26;
  if (!clean || clean.length > maxChars || !CJK_RE.test(clean)) return false;
  if (options.isNoise(clean)) return false;
  return node.bounds[2] - node.bounds[0] <= CARD_MAX_WIDTH;
}

function findRowTitle(
  snap: PageSnapshot,
  button: ScreenNode,
  topY: number,
  bottomRatio: number,
  options: VerticalPanelOptions,
): ScreenNode | null {
  const maxDx = options.titleMaxDx ?? 800;
  let best: { score: number; node: ScreenNode } | null = null;

  for (const node of snap.nodes) {
    if (node === button || !inListBounds(node, snap, topY, bottomRatio)) continue;
    const text = cleanNodeText(node);
    if (!isCandidateTitle(node, text, options)) continue;
    if (Math.abs(nodeY(node) - nodeY(button)) > PANEL_ROW_Y_TOLERANCE) continue;
    const dx = button.center.x - node.center.x;
    if (dx <= 0 || dx > maxDx) continue;
    const known = classifyTask(stableTitle(text)).kind !== "manual";
    const score = (known ? 0 : 10000) + dx;
    if (!best || score < best.score) best = { score, node };
  }
  return best?.node ?? null;
}

/**
 * 通用竖排任务面板解析器（打工「得体力」/ 走路「赚步数」/ 摇一摇「赚次数」/ 短剧「赚元宝」共用）：
 * 1. 按右侧「去完成 / 去浏览」按钮同行向左匹配标题；
 * 2. 按钮 OCR 漏读时兜底捞取已知可执行任务，并严格排除同行的「已完成 / 已领取」行。
 */
export function parseVerticalPanelTasks(
  snap: PageSnapshot,
  options: VerticalPanelOptions,
): TaskSpec[] {
  const tasks: TaskSpec[] = [];
  const seen = new Set<string>();
  const topY = resolveListTopY(snap, options);
  const bottomRatio = options.bottomRatio ?? 0.97;

  const buttons = snap.nodes
    .filter(
      (n) =>
        inListBounds(n, snap, topY, bottomRatio) &&
        TASK_ACTION_LABELS.some((label) => cleanNodeText(n).includes(label)),
    )
    .sort((a, b) => nodeY(a) - nodeY(b) || a.center.x - b.center.x);

  for (const button of buttons) {
    const titleNode = findRowTitle(snap, button, topY, bottomRatio, options);
    if (!titleNode) continue;
    const title = cleanNodeText(titleNode);
    const stable = stableTitle(title);
    const key = `${options.keyPrefix}|${stable}|${Math.round(nodeY(titleNode))}`;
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

  for (const node of snap.nodes) {
    if (!inListBounds(node, snap, topY, bottomRatio)) continue;
    const text = cleanNodeText(node);
    if (!isCandidateTitle(node, text, options)) continue;
    const rowDone = snap.nodes.some(
      (b) =>
        b !== node &&
        DONE_BUTTON_RE.test(cleanNodeText(b)) &&
        Math.abs(nodeY(b) - nodeY(node)) <= PANEL_ROW_Y_TOLERANCE &&
        b.center.x > node.center.x,
    );
    if (rowDone) continue;
    const stable = stableTitle(text);
    const classified = classifyTask(stable);
    if (classified.kind === "manual") continue;
    if (tasks.some((t) => stableTitle(t.title) === stable)) continue;
    const key = `${options.keyPrefix}|${stable}|${Math.round(nodeY(node))}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const progress = titleProgress(text);
    tasks.push({
      key,
      title: text,
      titleNode: node,
      kind: classified.kind,
      seconds: classified.seconds,
      progress: progress?.[0],
      progressTotal: progress?.[1],
      skipReason: classified.reason,
      needsClick: true,
    });
  }

  return tasks;
}

/**
 * 主页底部「滑动浏览30秒」浮泡解析（打工/走路/摇一摇/领元宝兑权益共用）：
 * 位置限定底部 20%，含「浏览/动浏览」+「N秒」且排除「收集 / 宝贝」。
 */
export function findBottomInlineBrowse(snap: PageSnapshot, keyPrefix = "work"): TaskSpec | null {
  const hit = bubbleLines(snap).find((line) => {
    const bare = line.text.replace(/\s/g, "");
    if (bare.includes("收集") || bare.includes("宝贝")) return false;
    if (!WORK_MALL_BROWSE_LABELS.some((label) => bare.includes(label))) return false;
    if (!/\d{1,3}\s*秒/.test(bare)) return false;
    const y = line.nodes.reduce((s, n) => s + nodeY(n), 0) / line.nodes.length;
    return y >= snap.height * 0.8;
  });
  if (!hit) return null;

  const text = hit.text.replace(/\s/g, "");
  const seconds = /(\d{1,3})\s*秒/.exec(text);
  const progress = titleProgress(text);
  return {
    key: `inline|browse|${keyPrefix}|${text}`,
    title: text,
    kind: "browse",
    seconds: seconds ? Number(seconds[1]) : 30,
    progress: progress?.[0],
    progressTotal: progress?.[1],
    needsClick: false,
  };
}
