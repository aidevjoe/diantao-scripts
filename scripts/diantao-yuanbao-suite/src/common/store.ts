import type { ScriptContext } from "@pilot/script-sdk";
import type { BaseParams } from "./types.js";
import { KV_PREFIX } from "./config.js";

/** 今日日期键（本地时区） */
export function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * 记录任务执行结果。
 * dryRun 是脚本语义开关：演练不写完成记录，避免污染真实统计。
 * （平台 dry-run 的 KV overlay 由平台侧处理，这里只管脚本语义。）
 */
export async function recordTaskRun<T extends BaseParams>(
  ctx: ScriptContext<T>,
  homeId: string,
  data: Record<string, unknown>,
): Promise<void> {
  if (ctx.params.dryRun) {
    ctx.log.debug("演练模式：跳过写入任务记录", data);
    return;
  }
  await ctx.store.set(`${KV_PREFIX}:${homeId}:${todayKey()}`, {
    at: Date.now(),
    homeId,
    ...data,
  });
}
