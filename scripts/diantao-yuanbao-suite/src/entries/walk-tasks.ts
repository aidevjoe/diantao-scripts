import { defineScript } from "@pilot/script-sdk";
import { isWalkPanelPage, WALK_MAIN_HOME, WALK_PANEL_HOME } from "../common/home.js";
import { runPhasedHomeTasks, type HomeLoopParams } from "../common/loop.js";
import { IMPLEMENTED_KINDS } from "../tasks/index.js";
import type { EntryResult } from "../common/types.js";

export interface WalkTasksParams extends HomeLoopParams {}

/**
 * 走路赚元宝：
 * 1. 走路主页底部「滑动浏览30秒」浮泡；
 * 2. 点右下角「赚步数」展开的「做任务赚步数」面板。
 */
export const walkTasks = defineScript<WalkTasksParams>({
  async run(ctx): Promise<EntryResult> {
    return await runPhasedHomeTasks(ctx, {
      label: "走路赚元宝",
      isPanelPage: isWalkPanelPage,
      mainLabel: "主页（底部滑动浏览）",
      mainHome: WALK_MAIN_HOME,
      panelLabel: "做任务赚步数面板",
      panelHome: WALK_PANEL_HOME,
      implementedKinds: IMPLEMENTED_KINDS,
    });
  },
});
