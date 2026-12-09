import { defineScript } from "@pilot/script-sdk";
import { RIGHTS_HOME } from "../common/home.js";
import { runHomeTasks, type HomeLoopParams } from "../common/loop.js";
import { IMPLEMENTED_KINDS } from "../tasks/index.js";
import type { EntryResult } from "../common/types.js";

export interface RightsTasksParams extends HomeLoopParams {}

/**
 * 领元宝兑权益：元宝中心 → 领元宝兑权益页 → 确保「快速领」tab → 做当前可见任务。
 * 不点「查看更多」：真机可见任务做完后，后续任务会自动顶上来。
 */
export const rightsTasks = defineScript<RightsTasksParams>({
  async run(ctx): Promise<EntryResult> {
    return await runHomeTasks(ctx, { home: RIGHTS_HOME, implementedKinds: IMPLEMENTED_KINDS });
  },
});
