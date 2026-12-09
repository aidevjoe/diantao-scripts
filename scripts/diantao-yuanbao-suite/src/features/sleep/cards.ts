import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot, TaskSpec } from "../../common/types.js";
import {
  CJK_RE,
  classifyTask,
  SLEEP_BUBBLE_REWARD_LABEL,
  SLEEP_BUBBLE_TITLE_MAX_CHARS,
  TASK_ACTION_LABELS,
  titleProgress,
} from "../sign-in/words.js";
import { findInlineBrowse } from "../sign-in/cards.js";

/**
 * 睡觉赚元宝的任务是页面上方一排圆形气泡，没有「去完成」按钮，点气泡/标题都能进任务。
 * 纯 OCR 会把气泡标题拆成上下两行（「浏览并收集」+「3朵花」），
 * 所以按 x 列把同一列上下相邻的文字块拼起来，再走和签到页相同的任务词表分类。
 */

interface Bubble {
  x: number;
  /** 气泡节点：奖励数字、进度、标题的 OCR 块，按 y 排序。 */
  nodes: ScreenNode[];
  text: string;
}

/** 同一列的 x 容差：真机四列中心约 138 / 278 / 530 / 782。 */
const COLUMN_TOLERANCE = 90;
/** 气泡整体在页面上方；下界取 46% 避开「午睡起床」和商品流。
 * 上界取 16%：奖励数字最高的气泡标题可到 y≈440（真机 2348 高的 19%），
 * 取 20% 会把「浏览并收集」这类偏上的标题整行切掉，只剩「3朵花」被误认成独立卡。 */
const BUBBLE_TOP_RATIO = 0.16;
const BUBBLE_BOTTOM_RATIO = 0.46;
/** 两张卡片标题行最大间距，超过就不是同一气泡。 */
const MAX_TITLE_GAP = 90;

/** 只留候选区里的短中文块；排除奖励数字、进度、商品价格和页面标题。 */
function candidateText(node: ScreenNode, snap: PageSnapshot): string | null {
  if (node.center.y < snap.height * BUBBLE_TOP_RATIO) return null;
  if (node.center.y > snap.height * BUBBLE_BOTTOM_RATIO) return null;
  // 端侧 OCR 会把气泡图标读成前引号粘在标题上（「浏览并收集），裁掉开头的噪声标点。
  const text = node.text.replace(/\s/g, "").replace(/^[「」『』く〈》>,，.、|]+/, "");
  if (!text || text.length > SLEEP_BUBBLE_TITLE_MAX_CHARS) return null;
  if (!CJK_RE.test(text)) return null;
  if (/^[（(]?\d+\s*\/\s*\d+/.test(text)) return null;
  if (/^\d+([.]\d+)?$/.test(text)) return null;
  if (text === SLEEP_BUBBLE_REWARD_LABEL || text === "元玉") return null;
  if (TASK_ACTION_LABELS.some((label) => text.includes(label))) return null;
  if (text.includes("睡觉赚元宝") || text.includes("气泡") || text.includes("刷新")) return null;
  return text;
}

/** 按 x 聚成列，列内按 y 排序；一列就是一个气泡。 */
function groupBubbles(snap: PageSnapshot): Bubble[] {
  const columns: Bubble[] = [];
  for (const node of snap.nodes) {
    const text = candidateText(node, snap);
    if (!text) continue;
    let column = columns.find((c) => Math.abs(c.x - node.center.x) <= COLUMN_TOLERANCE);
    if (!column) {
      column = { x: node.center.x, nodes: [], text: "" };
      columns.push(column);
    }
    column.nodes.push({ ...node, text });
  }
  for (const column of columns) column.nodes.sort((a, b) => a.center.y - b.center.y);

  // 一列里可能混进相邻气泡（如 x 相近的「注册万豪领」和「去玩1次猜价格游戏」），
  // 用 y 间距切开：同一气泡的标题行挨得近，不同气泡隔得远。
  const bubbles: Bubble[] = [];
  for (const column of columns) {
    let group: ScreenNode[] = [];
    const flush = () => {
      if (group.length === 0) return;
      bubbles.push({
        x: Math.round(group.reduce((sum, n) => sum + n.center.x, 0) / group.length),
        nodes: group,
        text: group.map((n) => n.text).join(""),
      });
      group = [];
    };
    for (const node of column.nodes) {
      if (group.length > 0 && node.center.y - group[group.length - 1].center.y > MAX_TITLE_GAP) flush();
      group.push(node);
    }
    flush();
  }
  bubbles.sort((a, b) => a.nodes[0].center.y - b.nodes[0].center.y || a.x - b.x);
  return bubbles;
}

/** 气泡上方同一列是否有「元宝」奖励数字，用来排除商品文案被误认成任务。 */
function hasRewardAbove(snap: PageSnapshot, bubble: Bubble): boolean {
  return snap.nodes.some((node) => {
    if (Math.abs(node.center.x - bubble.x) > COLUMN_TOLERANCE) return false;
    const top = bubble.nodes[0].center.y;
    if (!(node.center.y < top && node.center.y > top - 260)) return false;
    return /元(宝|玉)/.test(node.text) || /^\d+$/.test(node.text.replace(/\s/g, ""));
  });
}

/** 拼行后的标题节点：center 取多行标题的水平中心与整体纵向中心，点它等同点气泡。 */
function titleNode(bubble: Bubble): ScreenNode {
  const first = bubble.nodes[0];
  const left = Math.min(...bubble.nodes.map((n) => n.bounds[0]));
  const right = Math.max(...bubble.nodes.map((n) => n.bounds[2]));
  const top = Math.min(...bubble.nodes.map((n) => n.bounds[1]));
  const bottom = Math.max(...bubble.nodes.map((n) => n.bounds[3]));
  return {
    ...first,
    text: bubble.text,
    bounds: [left, top, right, bottom],
    center: { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) },
  };
}

/** 解析睡觉赚元宝页的任务气泡。 */
export function parseSleepTasks(snap: PageSnapshot): TaskSpec[] {
  const tasks: TaskSpec[] = [];
  const seen = new Set<string>();

  for (const bubble of groupBubbles(snap)) {
    const title = bubble.text;
    const classified = classifyTask(title);
    // 标题已被词表明确分成已知任务类型（flower/video/live/browse…）时，标题本身就是
    // 强信号——商品文案不会被分成这些类型，hasRewardAbove 只是用来兜住未识别的短标题。
    // 纯 OCR 下奖励节点（元宝/数字）会逐帧抖动到相邻列或漏读：真机常见场景中
    // 「浏览并收集3朵花」标题在 x≈281，奖励「5000/元宝」这帧却落在 x≈141 的邻列，
    // 差 140px 超过列容差，被本函数判成商品文案丢弃。解析帧识别到、重读帧丢卡，
    // sameTask 跨帧匹配失败，连续 3 次后主循环误收手——页面明明还有任务却结束。
    // 已知任务类型不再强制奖励节点同列正上方；未识别/manual 的短标题仍走原校验。
    const isKnownTask = !classified.reason && classified.kind !== "manual";
    if (!isKnownTask && !hasRewardAbove(snap, bubble)) continue;
    const key = `bubble|${title}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const progressNode = snap.nodes.find((node) => {
      if (Math.abs(node.center.x - bubble.x) > COLUMN_TOLERANCE) return false;
      const top = bubble.nodes[0].center.y;
      return node.center.y < top && node.center.y > top - 260 && titleProgress(node.text) !== null;
    });
    const progress = progressNode ? titleProgress(progressNode.text) : null;
    const node = titleNode(bubble);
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

  // 底部「滑动浏览30秒 +50 (0/6)」浮泡和签到页同形，直接复用同一解析器。
  const inline = findInlineBrowse(snap);
  if (inline && !tasks.some((t) => t.kind === "browse")) tasks.push(inline);
  return tasks;
}
