import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot } from "../../common/types.js";
import { cleanNodeText, nodeX, nodeY } from "../../common/matcher.js";
import { titleProgress } from "./words.js";

/**
 * 浏览任务读屏：进度角标与剩余秒数都从页面读，不用写死时间。
 * 墙上时间只是防卡死的安全阀。
 */

/** 任务行标题里的静态秒数（如「滑动浏览30秒（0/10）」）不是倒计时，必须排除。 */
const STATIC_HINT_WORDS = ["搜索", "宝贝", "元宝", "推荐", "("];

export type BubbleLine = { text: string; nodes: ScreenNode[] };

const BUBBLE_LINES_CACHE = new WeakMap<PageSnapshot, BubbleLine[]>();

/**
 * iOS 真机把计时浮泡拆成单字节点：
 *   [3]"滑动浏览" [4]"11" [5]"秒" [6]"+" [7]"50" [8]"(3/6)"，全在 y≈410 一行。
 * 按快照对象缓存拼行结果，避免单帧内 readBrowseProgress / readBrowseCountdown / hasBrowseTimer 重复排序拼行。
 */
export function bubbleLines(snap: PageSnapshot): BubbleLine[] {
  const cached = BUBBLE_LINES_CACHE.get(snap);
  if (cached) return cached;

  const lines: Array<{ y: number; left: number; right: number; text: string; nodes: ScreenNode[] }> = [];
  const nodes = snap.nodes
    .filter((n) => cleanNodeText(n))
    .sort((a, b) => nodeY(a) - nodeY(b) || nodeX(a) - nodeX(b));

  for (const node of nodes) {
    const t = cleanNodeText(node);
    const y = nodeY(node);
    const line = lines.find(
      (l) => Math.abs(l.y - y) <= 20 && node.bounds[0] >= l.left - 60 && node.bounds[0] <= l.right + 60,
    );
    if (line) {
      line.text += t;
      line.right = Math.max(line.right, node.bounds[2]);
      line.nodes.push(node);
    } else {
      lines.push({ y, left: node.bounds[0], right: node.bounds[2], text: t, nodes: [node] });
    }
  }
  const result = lines.map((l) => ({ text: l.text, nodes: l.nodes }));
  BUBBLE_LINES_CACHE.set(snap, result);
  return result;
}

/** 把可能粘了杂字的计时浮泡整成可匹配文本；不是浮泡则 null。 */
function bubbleText(text: string): string | null {
  let bare = text.replace(/\s/g, "");
  if (bare.includes("（")) return null;
  bare = bare.replace(/[+＋]\d+.*$/, "").replace(/\(\s*\d+\s*\/\s*\d+\s*\).*$/, "");
  if (bare.length > 18 || STATIC_HINT_WORDS.some((w) => bare.includes(w))) return null;
  if (bare.includes("/") || bare.includes("(")) return null;
  return bare;
}

/** 剩余秒数：认「滑动浏览N秒」「浏览N秒」「N秒后完成/领取/发放」「剩余N秒」。 */
export function readBrowseCountdown(snap: PageSnapshot): number | null {
  for (const line of bubbleLines(snap)) {
    const bare = bubbleText(line.text);
    if (bare) {
      const m = /(?:滑动浏览|浏览|逛店|逛逛)\s*(\d{1,2})\s*秒?/.exec(bare);
      if (m) return Number(m[1]);
    }
    const patterns = [
      /(\d{1,4})\s*秒后(?:完成|领取|发放|获得|领奖)/,
      /剩余\s*(\d{1,4})\s*秒/,
    ];
    for (const re of patterns) {
      const m = re.exec(line.text);
      if (m) return Number(m[1]);
    }
  }
  return null;
}

/** 当前浏览条是否可见：拼好的行里出现「滑动浏览」且不是静态任务行标题。 */
export function hasBrowseTimer(snap: PageSnapshot): boolean {
  return bubbleLines(snap).some((line) => {
    const bare = bubbleText(line.text);
    return Boolean(bare && /^(?:滑动浏览|动浏览|浏览|逛店|逛逛)\d{0,3}\s*秒?$/.test(bare));
  });
}

/**
 * 进度角标：只从浏览浮泡读，返回 (当前, 总数)。
 */
export function readBrowseProgress(snap: PageSnapshot, title: string): [number, number] | null {
  const wanted = title.replace(/\s/g, "");
  for (const node of snap.nodes) {
    if (!wanted || !cleanNodeText(node).includes(wanted)) continue;
    const p = titleProgress(node.text);
    if (p) return p;
  }
  for (const line of bubbleLines(snap)) {
    const bare = line.text.replace(/\s/g, "");
    if (!/^(?:滑动浏览|浏览|逛店|逛逛)\d{0,3}\s*秒?/.test(bare)) continue;
    const p = titleProgress(line.text);
    if (p) return p;
  }
  for (const node of snap.nodes) {
    const compact = cleanNodeText(node);
    if (compact.length > 24 || !/[+＋]\d+/.test(compact)) continue;
    const p = titleProgress(node.text);
    if (p) return p;
  }
  return null;
}
