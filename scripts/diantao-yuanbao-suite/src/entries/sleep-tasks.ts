import { defineScript } from "@pilot/script-sdk";
import { SLEEP_HOME } from "../common/home.js";
import { runHomeTasks, type HomeLoopParams } from "../common/loop.js";
import { IMPLEMENTED_KINDS } from "../tasks/index.js";
import type { EntryResult } from "../common/types.js";

export interface SleepTasksParams extends HomeLoopParams {}

export const sleepTasks = defineScript<SleepTasksParams>({
  async run(ctx): Promise<EntryResult> {
    return await runHomeTasks(ctx, { home: SLEEP_HOME, implementedKinds: IMPLEMENTED_KINDS });
  },
});
