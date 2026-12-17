import type { TaskKind, TaskRunner, TaskResult, PageSnapshot, BaseParams, TaskHome } from "../common/types.js";
import type { ScriptContext } from "@pilot/script-sdk";
import { runVideo } from "./video.js";
import { runLive } from "./live.js";
import { runBrowse } from "./browse.js";
import { runBrowseDetail } from "./browse-detail.js";
import { runFlower } from "./flower.js";
import { runSearchFlower } from "./search-flower.js";
import { runSearchBrowseCard } from "./search-browse-card.js";
import { runMallEnergy } from "./mall-energy.js";

/** 当前实现的执行器。其他类型统一 skipped，绝不误点。 */
export const RUNNERS: Partial<Record<TaskKind, TaskRunner>> = {
  video: runVideo,
  live: runLive,
  browse: runBrowse,
  "browse-detail": runBrowseDetail,
  flower: runFlower,
  // 「搜索宝贝后收集花朵」先输入商品词进结果页，再走集花浮层收集。
  "search-flower": runSearchFlower,
  // 「搜索宝贝后浏览45秒」任务卡：先输入商品词进结果页，再浏览到发奖（区别于直接无效滑动的 browse）。
  "search-browse": runSearchBrowseCard,
  // 打工页右上角商城体力卡：进商城滑浮标，只滑不点。
  "mall-energy": runMallEnergy,
};

/** 已实现任务类型清单：入口直接用它声明支持范围，新增执行器只改 RUNNERS 一处。 */
export const IMPLEMENTED_KINDS: ReadonlySet<string> = new Set(Object.keys(RUNNERS));

/** 本期未实现但保留契约的类型。 */
export const PLACEHOLDER_KINDS: ReadonlySet<TaskKind> = new Set<TaskKind>([
  "guess_price",
  "manual",
]);

export function isImplemented(kind: TaskKind): boolean {
  return typeof RUNNERS[kind] === "function";
}

/** 未实现类型的结果：明确记录跳过原因，无点击副作用。 */
export function skippedResult(kind: TaskKind, title: string, reason: string): TaskResult {
  return {
    ok: false,
    kind,
    title,
    evidence: `跳过：${reason}`,
    reason,
  };
}

export async function runTask<T extends BaseParams>(
  ctx: ScriptContext<T>,
  kind: TaskKind,
  task: Parameters<TaskRunner<T>>[1],
  before: PageSnapshot,
  home: TaskHome,
): Promise<TaskResult> {
  const runner = RUNNERS[kind];
  if (!runner) {
    const reason = PLACEHOLDER_KINDS.has(kind)
      ? `任务类型「${kind}」本期未实现，已跳过`
      : `未知任务类型「${kind}」`;
    ctx.log.decide(`跳过「${titleOf(task)}」`, reason);
    return skippedResult(kind, titleOf(task), reason);
  }
  return await (runner as TaskRunner<T>)(ctx, task, before, home);
}

function titleOf(task: Parameters<TaskRunner>[1]): string {
  return task.title;
}
