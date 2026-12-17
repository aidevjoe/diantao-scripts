import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot, TaskSpec } from "../../common/types.js";
import {
  CJK_RE,
  classifyTask,
  DEFAULT_UNKNOWN,
  stableTitle,
  titleProgress,
} from "../../common/classifier.js";
import { cleanNodeText, nodeY } from "../../common/matcher.js";
import { findBottomInlineBrowse } from "../../common/panel-cards.js";
import { isQuickTabActive } from "./tabs.js";

/**
 * 快速领任务只在页头卡片区。这里只圈定纵向范围，不做「标题↔去完成按钮」的水平配对：
 * 真机验证点标题与点「去完成」进的是同一个任务落地页（均进「点击3个商品」等），
 * 因此直接把标题节点当入口，和睡觉页气泡任务同一范式——零 dx 阈值，天然分辨率无关。
 */
const ROW_TOP_RATIO = 0.15;
const ROW_BOTTOM_RATIO = 0.34;
/** 第三张卡标题 y≈0.341 屏高，比 0.34 略低；留 30px 绝对余量即可，不碰下方「查看更多」sheet。 */
const ROW_BOTTOM_MARGIN_PX = 30;

function inQuickList(node: ScreenNode, snap: PageSnapshot): boolean {
  const y = nodeY(node);
  return y >= snap.height * ROW_TOP_RATIO && y <= snap.height * ROW_BOTTOM_RATIO + ROW_BOTTOM_MARGIN_PX;
}

/**
 * 判断一个节点是否是任务卡标题。
 * 只用文案语义和纵向位置，不依赖任何按钮或横向距离。
 * 已知 manual（下单/答题/第三方）也要保留，供 common/loop.ts 记「跳过」；
 * 未识别文案仍按原有策略过滤，避免商品文案/误读文本冒进任务列表。
 */
function asTaskTitle(node: ScreenNode, snap: PageSnapshot): { title: string; stable: string } | null {
  if (!inQuickList(node, snap)) return null;
  const text = cleanNodeText(node);
  if (!text || text.length > 28 || !CJK_RE.test(text)) return null;
  // 奖励数字 / 进度角标 / 纯数字、动作按钮、tab 文案都不是标题。
  if (/^[+＋]/.test(text)) return null;
  if (/^\d+([.]\d+)?$/.test(text)) return null;
  if (/^\d+([.]\d+)?\s*(元宝|金币|步数|元)/.test(text)) return null;
  if (/去完成|已完成|查看更多|最高|明天领|签到领|快速领|下单返/.test(text)) return null;

  // 已完成卡（3/3）不再是当前可做任务；不解析它，也避免误点回已完成页。
  const progress = titleProgress(text);
  if (progress && progress[0] >= progress[1]) return null;

  const stable = stableTitle(text);
  const classified = classifyTask(stable);
  // 未知文案保持原策略不收；已知 manual 带 skipReason 进入列表，由主循环记账后跳过。
  if (classified.reason === DEFAULT_UNKNOWN.reason) return null;
  return { title: text, stable };
}

/**
 * 解析「领元宝兑权益」快速领 tab 当前可见任务。
 * 不点「查看更多」：做完当前可见任务后，后续任务会自动顶上来。
 * 直接点标题进任务（真机验证与点「去完成」等价），无需配对按钮，故不受屏宽影响。
 */
export function parseRightsTasks(snap: PageSnapshot): TaskSpec[] {
  if (!isQuickTabActive(snap)) return [];
  const tasks: TaskSpec[] = [];
  const seen = new Set<string>();

  const candidates = snap.nodes
    .map((node) => ({ node, parsed: asTaskTitle(node, snap) }))
    .filter((item): item is { node: ScreenNode; parsed: { title: string; stable: string } } => item.parsed !== null)
    .sort((a, b) => nodeY(a.node) - nodeY(b.node) || a.node.center.x - b.node.center.x);

  for (const { node, parsed } of candidates) {
    const { title, stable } = parsed;
    const key = `rights|${stable}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const classified = classifyTask(stable);
    const progress = titleProgress(title);
    tasks.push({
      key,
      title,
      titleNode: node,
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
