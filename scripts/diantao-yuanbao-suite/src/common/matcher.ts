import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot } from "./types.js";

/** 在节点里找包含任一文案的节点。 */
export function findAny(snap: PageSnapshot, labels: readonly string[]): ScreenNode | null {
  for (const label of labels) {
    const node = snap.find(label);
    if (node) return node;
  }
  return null;
}

/** 同现判定：命中数达到 threshold 才算。 */
export function hitCount(snap: PageSnapshot, labels: readonly string[]): number {
  const seen = new Set<string>();
  for (const label of labels) {
    if (snap.has(label)) seen.add(label);
  }
  return seen.size;
}

export function coOccurs(snap: PageSnapshot, labels: readonly string[], threshold = 2): boolean {
  return hitCount(snap, labels) >= threshold;
}

/** 底部 tab：必须贴着屏幕下沿且为短 tab 文案，避免误命中页面底部的广告/横幅（如「点淘充话费享优惠」）。 */
export function findBottomTab(snap: PageSnapshot, label: string, ratio = 0.88): ScreenNode | null {
  const exact = snap.nodes.find(
    (n) => n.text.replace(/\s/g, "") === label && n.center.y >= snap.height * ratio,
  );
  if (exact) return exact;
  return (
    snap.nodes.find((n) => {
      const clean = n.text.replace(/\s/g, "");
      return clean.includes(label) && clean.length <= label.length + 1 && n.center.y >= snap.height * ratio;
    }) ?? null
  );
}

/** 同一行、位于标题右侧且 y 差在容差内的按钮。 */
export function findRowButton(
  snap: PageSnapshot,
  title: ScreenNode,
  labels: readonly string[],
  yTolerance = 120,
): ScreenNode | null {
  return (
    snap.nodes.find(
      (n) =>
        labels.some((label) => n.text.includes(label)) &&
        Math.abs(n.center.y - title.center.y) < yTolerance &&
        n.center.x > title.center.x,
    ) ?? null
  );
}

/** 节点中心距离（曼哈顿距离），用于同名卡片就近匹配。 */
export function distance(a: ScreenNode, b: ScreenNode): number {
  return Math.abs(a.center.x - b.center.x) + Math.abs(a.center.y - b.center.y);
}

/** 坐标点去重（容差内视为已点过）。 */
export function isNearPoint(
  point: { x: number; y: number },
  points: ReadonlyArray<{ x: number; y: number }>,
  tolerance: number,
): boolean {
  return points.some(
    (p) => Math.abs(p.x - point.x) <= tolerance && Math.abs(p.y - point.y) <= tolerance,
  );
}

const CLEAN_TEXT_CACHE = new WeakMap<ScreenNode, string>();

/** 去除节点文本中的所有空白字符；按节点对象缓存以减少单帧内重复正则开销。 */
export function cleanNodeText(node: ScreenNode): string {
  let cached = CLEAN_TEXT_CACHE.get(node);
  if (cached === undefined) {
    cached = (node.text || "").replace(/\s/g, "");
    CLEAN_TEXT_CACHE.set(node, cached);
  }
  return cached;
}

function nodeText(node: ScreenNode): string {
  return (node.text || node.contentDesc || "").trim();
}

export function nodeX(node: ScreenNode): number {
  return node.center?.x ?? (node.bounds[0] + node.bounds[2]) / 2;
}

export function nodeY(node: ScreenNode): number {
  return node.center?.y ?? (node.bounds[1] + node.bounds[3]) / 2;
}

export function nodeWidth(node: ScreenNode): number {
  return node.bounds[2] - node.bounds[0];
}

export function nodeHeight(node: ScreenNode): number {
  return node.bounds[3] - node.bounds[1];
}

/**
 * 整行容器：文本把标题+描述+按钮拼一起，bounds 覆盖整行甚至整个列表。
 * 真机证据：元宝中心「今日签到」整行容器 bounds=[0,765,1206,1305]，
 * 它的中心 (603,1035) 落在上一张「赚钱卡」(558~1095) 的热区里，点它会进错页面。
 */
export function isRowContainer(node: ScreenNode, snap: PageSnapshot): boolean {
  return nodeWidth(node) > snap.width * 0.6 || nodeHeight(node) > snap.height * 0.12;
}

interface MergedLine {
  text: string;
  left: number;
  right: number;
  y: number;
  nodes: ScreenNode[];
}

/**
 * 把同一行的相邻节点拼起来：iOS 无障碍常把中文拆成单字节点，标题也会被拆。
 * 判定相邻：纵向中心差 ≤28、横向间隙在 [-40, 80]。
 * 整行容器先排除，否则它会把所有小节点吸附到自己身上。
 */
function mergeLines(snap: PageSnapshot): MergedLine[] {
  const lines: MergedLine[] = [];
  const nodes = snap.nodes
    .filter((node) => nodeText(node) && !isRowContainer(node, snap))
    .sort((a, b) => nodeY(a) - nodeY(b) || nodeX(a) - nodeX(b));

  for (const node of nodes) {
    const line = lines.find(
      (item) =>
        Math.abs(item.y - nodeY(node)) <= 28 &&
        node.bounds[0] >= item.right - 40 &&
        node.bounds[0] <= item.right + 80,
    );
    if (line) {
      line.text += nodeText(node);
      line.right = Math.max(line.right, node.bounds[2]);
      line.nodes.push(node);
    } else {
      lines.push({
        text: nodeText(node),
        left: node.bounds[0],
        right: node.bounds[2],
        y: nodeY(node),
        nodes: [node],
      });
    }
  }
  return lines;
}

/**
 * 定位入口行，只认标题文本，点击也只点标题坐标。
 * 不认同行按钮文案：真机上按钮文案多变（去看看 / 去签到 / 去完成），词表永远收不全。
 * 返回合成标题节点（center 为标题行水平中心），而不是整行容器的中心。
 */
export function findTitleEntry(
  snap: PageSnapshot,
  titleLabels: readonly string[],
): ScreenNode | null {
  // 先看单个原始节点是否本身就是完整标题。元宝中心「玩赚元宝鸭」是四张卡横排同一行，
  // 拼行会把相邻卡片连成一条（如「打工賺元宝…睡觉赚元宝」），从拼行里认不出后面的卡。
  // 独立标题节点是最强信号，直接返回它；整行容器先排除，避免点到大容器中心进错页面。
  const exact = snap.nodes.find(
    (node) =>
      !isRowContainer(node, snap) &&
      titleLabels.some((title) => nodeText(node) === title),
  );
  if (exact) return exact;

  // OCR 常把横排多张入口卡拼成一个节点（真机「打工賺元宝摇一播嫌元宝」，
  // bounds 宽 ~750px 超过 60% 屏宽被 isRowContainer 排除，mergeLines 也进不去）。
  // 这类节点虽然宽，但仍是"一行卡"，不是整页容器：只要以标题开头、宽度 <90% 屏宽，
  // 就按标题在行首的比例估算点击点（左收紧），避免点到大容器中心进错页。
  const stitched = snap.nodes.find((node) => {
    const text = nodeText(node);
    if (!text || text.length > 24) return false;
    const width = nodeWidth(node);
    if (width < 1 || width > snap.width * 0.9) return false;
    if (nodeHeight(node) > snap.height * 0.12) return false;
    return titleLabels.some((title) => text === title || text.startsWith(title));
  });
  if (stitched) {
    const title = titleLabels.find((t) => nodeText(stitched).startsWith(t)) ?? titleLabels[0];
    const [left, top, right, bottom] = stitched.bounds;
    const ratio = Math.min(title.length / nodeText(stitched).length, 0.5);
    const x = Math.round(left + (right - left) * ratio * 0.8);
    return {
      ...stitched,
      text: nodeText(stitched),
      bounds: [left, top, right, bottom],
      center: { x, y: Math.round((top + bottom) / 2) },
    };
  }

  for (const line of mergeLines(snap)) {
    const title = titleLabels.find((t) => line.text === t || line.text.startsWith(t));
    if (!title) continue;
    const first = line.nodes[0];
    // OCR 常把「今日签到」和后面的描述合成一个整段节点。点整段中心会落到描述文字上（不可点），
    // 标题在行首：按标题字数占比估算标题区域，点击 x 收在标题内。
    const tail = line.text.slice(title.length);
    let x = Math.round((line.left + line.right) / 2);
    if (tail.length > 0) {
      const width = line.right - line.left;
      const ratio = title.length / line.text.length;
      x = Math.round(line.left + (width * Math.min(ratio, 0.5)) / 2);
    }
    return {
      ...first,
      text: line.text,
      bounds: [line.left, first.bounds[1], line.right, first.bounds[3]],
      center: { x, y: Math.round(line.y) },
    };
  }
  // 整行被 iOS 合成一个元素（没有独立标题子节点）时：只认"一行高"的容器，
  // 排除把整个列表包起来的巨型容器；按高度排序取最矮的，越贴近一行点中心越准。
  const container = snap.nodes
    .filter((node) => {
      const text = nodeText(node);
      const height = nodeHeight(node);
      if (!text || height < snap.height * 0.05 || height > snap.height * 0.35) return false;
      if (nodeWidth(node) < snap.width * 0.5) return false;
      return titleLabels.some((title) => text.includes(title));
    })
    .sort((a, b) => nodeHeight(a) - nodeHeight(b))[0];
  if (!container) return null;
  const label = titleLabels.find((title) => nodeText(container).includes(title)) ?? titleLabels[0];
  return { ...container, text: `${label}（整行合并）` };
}
