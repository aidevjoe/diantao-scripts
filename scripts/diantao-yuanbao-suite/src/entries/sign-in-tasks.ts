import { defineScript } from "@pilot/script-sdk";
import { SIGN_IN_HOME } from "../common/home.js";
import { runHomeTasks, type HomeLoopParams } from "../common/loop.js";
import { IMPLEMENTED_KINDS } from "../tasks/index.js";
import type { EntryResult } from "../common/types.js";

export interface SignInTasksParams extends HomeLoopParams {}

export const signInTasks = defineScript<SignInTasksParams>({
  async run(ctx): Promise<EntryResult> {
    return await runHomeTasks(ctx, { home: SIGN_IN_HOME, implementedKinds: IMPLEMENTED_KINDS });
  },
});
