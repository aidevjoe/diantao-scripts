import type { TaskKind, TaskSpec } from "./types.js";

export const CJK_RE = /[\u4e00-\u9fff]/;
export const PROGRESS_RE = /[（(]\s*(\d+)\s*\/\s*(\d+)\s*[）)]/;
export const SECONDS_RE = /(\d+)\s*秒/;
export const MINUTES_RE = /(\d+)\s*分钟/;
export const FLOWERS_RE = /(\d+)\s*朵花/;

/** 任务分类规则：顺序即优先级，具体规则必须排在泛化规则前面。 */
export interface TaskRule {
  keyword: string;
  kind: TaskKind;
  seconds: number;
  reason?: string;
}

/**
 * 任务别名分组：同类任务的所有 OCR 等价写法收敛到一处。
 * 顺序即优先级：group 排列顺序 + 组内 aliases 顺序决定匹配优先级，
 * 泛化词（「直播」「浏览」「收集」「看视」）必须在各自具体词之后。
 */
interface AliasGroup {
  kind: TaskKind;
  seconds: number;
  reason?: string;
  aliases: readonly string[];
}

const TASK_ALIAS_GROUPS: readonly AliasGroup[] = [
  {
    kind: "search-flower",
    seconds: 120,
    aliases: ["搜索宝贝并收集", "搜素宝贝并收集", "搜素宝贝井收集", "搜索宝贝井收集"],
  },
  { kind: "browse-detail", seconds: 90, aliases: ["优惠宝贝"] },
  { kind: "search-browse", seconds: 45, aliases: ["搜索宝贝后浏览", "搜素宝贝后浏览", "接素宝贝后浏览"] },
  { kind: "live", seconds: 180, aliases: ["看黄金8点档直播"] },
  { kind: "manual", seconds: 0, reason: "需要搜索商品后答题，跳过", aliases: ["搜索"] },
  {
    kind: "video",
    seconds: 90,
    aliases: ["看视频", "看视頻", "看视颜", "春视频", "看直择", "春初频", "看初频", "看视"],
  },
  {
    kind: "live",
    seconds: 75,
    aliases: ["看直播", "看直真播", "看直搭", "看重搔", "看重擂", "看重播"],
  },
  { kind: "live", seconds: 60, aliases: ["直播间", "逛直播", "直播"] },
  { kind: "manual", seconds: 0, reason: "需要答题，跳过", aliases: ["猜价格"] },
  { kind: "manual", seconds: 0, reason: "跳转第三方App，跳过", aliases: ["头条极速版", "头条极遠", "饿了么果园", "蚂蚁庄园"] },
  { kind: "manual", seconds: 0, reason: "需要下单，跳过", aliases: ["元宝商城下单", "元宝商坡下单"] },
  { kind: "flower", seconds: 120, aliases: ["浏览并收集", "浏览井收集", "浏政并收集", "收集"] },
  { kind: "browse", seconds: 30, aliases: ["逛店", "滑动浏览", "浏览"] },
];

export const TASK_RULES: readonly TaskRule[] = TASK_ALIAS_GROUPS.flatMap((group) =>
  group.aliases.map((keyword) => ({
    keyword,
    kind: group.kind,
    seconds: group.seconds,
    reason: group.reason,
  })),
);

export const DEFAULT_UNKNOWN: { kind: TaskKind; seconds: number; reason: string } = {
  kind: "manual",
  seconds: 0,
  reason: "未识别任务类型，跳过",
};

const LIVE_OCR_CHAR_CLUSTER = /[播搭搔擂笛]/;
const VIDEO_OCR_CHAR_CLUSTER = /[频頻颜择初]/;

function classifyTimerByShape(clean: string): { kind: TaskKind; seconds: number } | null {
  if (!clean.includes("看") || !SECONDS_RE.test(clean)) return null;
  const liveHit = LIVE_OCR_CHAR_CLUSTER.test(clean);
  const videoHit = VIDEO_OCR_CHAR_CLUSTER.test(clean);
  if (liveHit === videoHit) return null;
  const kind: TaskKind = liveHit ? "live" : "video";
  const sec = SECONDS_RE.exec(clean);
  const min = MINUTES_RE.exec(clean);
  const seconds = sec ? Number(sec[1]) : min ? Number(min[1]) * 60 : kind === "live" ? 75 : 90;
  return { kind, seconds };
}

/** 分类任务标题；返回秒数从标题里的 N秒 / N分钟 动态覆盖。 */
export function classifyTask(title: string): { kind: TaskKind; seconds: number; reason?: string } {
  const clean = title.trim();
  if (!clean || "©®™•·，,。.+-/＊*".includes(clean[0])) {
    return DEFAULT_UNKNOWN;
  }
  for (const rule of TASK_RULES) {
    if (!clean.includes(rule.keyword)) continue;
    let seconds = rule.seconds;
    if (["video", "live", "browse"].includes(rule.kind)) {
      const sec = SECONDS_RE.exec(clean);
      const min = MINUTES_RE.exec(clean);
      if (sec) seconds = Number(sec[1]);
      else if (min) seconds = Number(min[1]) * 60;
    }
    return { kind: rule.kind, seconds, reason: rule.reason };
  }
  return classifyTimerByShape(clean) ?? DEFAULT_UNKNOWN;
}

export function stableTitle(title: string): string {
  return title.replace(PROGRESS_RE, "").trim();
}

/** 判断两帧里的任务是不是同一张卡（语义指纹：类型 + 时长 + 可选进度）。 */
export function sameTask(a: TaskSpec, b: TaskSpec): boolean {
  if (a.kind !== b.kind || a.seconds !== b.seconds) return false;
  if (a.progress != null && b.progress != null && a.progress !== b.progress) return false;
  if (a.progressTotal != null && b.progressTotal != null && a.progressTotal !== b.progressTotal) return false;
  return true;
}

export function titleProgress(title: string): [number, number] | null {
  const m = PROGRESS_RE.exec(title);
  if (!m) return null;
  const current = Number(m[1]);
  const total = Number(m[2]);
  if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0 || current < 0 || current > total) {
    return null;
  }
  return [current, total];
}
