import { defineScript } from "@pilot/script-sdk";
import { DRAMA_HOME } from "../common/home.js";
import { runHomeTasks, type HomeLoopParams } from "../common/loop.js";
import { IMPLEMENTED_KINDS } from "../tasks/index.js";
import type { EntryResult } from "../common/types.js";

export interface DramaTasksParams extends HomeLoopParams {}

/**
 * 看短剧赚元宝：点淘首页 → 顶部「短剧」tab → 右侧「赚元宝」浮标 → 解析任务卡 → 执行 → 核验。
 */
export const dramaTasks = defineScript<DramaTasksParams>({
  async run(ctx): Promise<EntryResult> {
    return await runHomeTasks(ctx, { home: DRAMA_HOME, implementedKinds: IMPLEMENTED_KINDS });
  },
});
