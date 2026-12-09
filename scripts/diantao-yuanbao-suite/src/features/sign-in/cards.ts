import type { ScreenNode } from "@pilot/script-sdk";
import type { PageSnapshot, TaskSpec } from "../../common/types.js";
import { cleanNodeText } from "../../common/matcher.js";
import { bubbleLines } from "./browse-progress.js";
import {
  CARD_MAX_WIDTH,
  CARD_NOISE_RE,
  CARD_TITLE_MAX_CHARS,
  CARD_TITLE_MAX_GAP,
  CARDS_COLUMN_TOLERANCE,
  CJK_RE,
  TASK_ACTION_LABELS,
  classifyTask,
  stableTitle,
  titleProgress,
} from "./words.js";

interface Card {
  title: ScreenNode;
  button: ScreenNode;
  progress: [number, number] | null;
}

/** 从按钮正上方同一列找标题；已知任务优先于距离。 */
function findCardTitle(snap: PageSnapshot, button: ScreenNode): ScreenNode | null {
  const bx = button.center.x;
  const by = button.center.y;
  let best: { score: [number, number]; node: ScreenNode } | null = null;

  for (const node of snap.nodes) {
    if (node === button) continue;
    const text = cleanNodeText(node);
    if (!text || text.length > CARD_TITLE_MAX_CHARS) continue;
    if (!CJK_RE.test(text)) continue;
    if (CARD_NOISE_RE.test(text)) continue;
    if (node.bounds[2] - node.bounds[0] > CARD_MAX_WIDTH) continue;

    const nx = node.center.x;
    const ny = node.center.y;
    if (Math.abs(nx - bx) > CARDS_COLUMN_TOLERANCE) continue;
    const gap = by - ny;
    if (gap <= 0 || gap > CARD_TITLE_MAX_GAP) continue;

    const known = classifyTask(stableTitle(text)).kind !== "manual";
    const score: [number, number] = [known ? 0 : 1, gap];
    if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) {
      best = { score, node };
    }
  }
  return best?.node ?? null;
}

/** 标题里的进度，或标题与按钮之间同列的进度节点。 */
function findCardProgress(snap: PageSnapshot, title: ScreenNode, button: ScreenNode): [number, number] | null {
  const inline = titleProgress(title.text);
  if (inline) return inline;

  for (const node of snap.nodes) {
    const p = titleProgress(node.text);
    if (!p) continue;
    if (Math.abs(node.center.x - title.center.x) > CARDS_COLUMN_TOLERANCE) continue;
    if (!(title.center.y < node.center.y && node.center.y < button.center.y)) continue;
    return p;
  }
  return null;
}

/** 抽出所有卡片，并按标题分组加序号。 */
function parseCards(snap: PageSnapshot): Array<Card & { ordinal: number }> {
  const found: Card[] = [];
  for (const button of snap.nodes) {
    if (!TASK_ACTION_LABELS.some((label) => button.text.includes(label))) continue;
    const title = findCardTitle(snap, button);
    if (!title) continue;
    found.push({ title, button, progress: findCardProgress(snap, title, button) });
  }
  found.sort((a, b) => a.title.bounds[1] - b.title.bounds[1] || a.title.bounds[0] - b.title.bounds[0]);

  const counters = new Map<string, number>();
  return found.map((card) => {
    const name = cleanNodeText(card.title);
    const ordinal = counters.get(name) ?? 0;
    counters.set(name, ordinal + 1);
    return { ...card, ordinal };
  });
}

/** 解析签到页上的任务。 */
export function parseTasks(snap: PageSnapshot): TaskSpec[] {
  const tasks: TaskSpec[] = [];
  const seen = new Set<string>();
  const inline = findInlineBrowse(snap);

  for (const card of parseCards(snap)) {
    const title = cleanNodeText(card.title);
    const stable = stableTitle(title);
    const classified = classifyTask(stable);
    if (inline && classified.kind === "browse" && /滑动浏览|浏览/.test(title)) continue;
    const group = `card|${stable}|${card.ordinal}`;
    const key = card.progress ? `${group}#${card.progress[0]}` : group;

    const { kind, seconds, reason } = classified;
    if (seen.has(key)) continue;
    seen.add(key);

    tasks.push({
      key,
      title,
      action: card.button,
      titleNode: card.title,
      kind,
      seconds,
      progress: card.progress?.[0],
      progressTotal: card.progress?.[1],
      skipReason: reason,
      needsClick: card.button !== card.title,
    });
  }

  if (inline && !tasks.some((t) => t.kind === "browse")) tasks.push(inline);
  return tasks;
}

/** 页内「滑动浏览30秒 +100（0/6）」这类无按钮计时条：只滑不点，点了会跳商品详情做废任务。 */
export function findInlineBrowse(snap: PageSnapshot): TaskSpec | null {
  const line = bubbleLines(snap).find((l) => {
    const bare = l.text.replace(/\s/g, "");
    if (/收集|优惠宝贝|猜价格/.test(bare)) return false;
    return /^.{0,1}(?:滑动浏览|浏览)\d{1,3}\s*秒[+＋●]\d+/.test(bare);
  });
  if (!line) return null;
  const secondsMatch = /(\d{1,3})\s*秒/.exec(line.text);
  const progress = titleProgress(line.text);
  const stable = line.text.replace(/\s/g, "");
  return {
    key: `inline|browse|${stable}`,
    title: stable,
    kind: "browse",
    seconds: secondsMatch ? Number(secondsMatch[1]) : 30,
    progress: progress?.[0],
    progressTotal: progress?.[1],
    needsClick: false,
  };
}
