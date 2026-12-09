import { defineScript } from "@pilot/script-sdk";
import { isShakePanelPage, SHAKE_MAIN_HOME, SHAKE_PANEL_HOME } from "../common/home.js";
import { runPhasedHomeTasks, type HomeLoopParams } from "../common/loop.js";
import { IMPLEMENTED_KINDS } from "../tasks/index.js";
import type { EntryResult } from "../common/types.js";

export interface ShakeTasksParams extends HomeLoopParams {}

/**
 * 摇一摇赚元宝：
 * 1. 摇一摇主页底部「滑动浏览30秒」浮泡；
 * 2. 点右侧「赚次数」展开的「做任务赚次数」面板。
 */
export const shakeTasks = defineScript<ShakeTasksParams>({
  async run(ctx): Promise<EntryResult> {
    return await runPhasedHomeTasks(ctx, {
      label: "摇一摇赚元宝",
      isPanelPage: isShakePanelPage,
      mainLabel: "主页（底部滑动浏览）",
      mainHome: SHAKE_MAIN_HOME,
      panelLabel: "做任务赚次数面板",
      panelHome: SHAKE_PANEL_HOME,
      implementedKinds: IMPLEMENTED_KINDS,
    });
  },
});
