import { defineScript } from "@pilot/script-sdk";
import { isWorkPanelPage, WORK_MAIN_HOME, WORK_PANEL_HOME } from "../common/home.js";
import { runPhasedHomeTasks, type HomeLoopParams } from "../common/loop.js";
import { IMPLEMENTED_KINDS } from "../tasks/index.js";
import type { EntryResult } from "../common/types.js";

export interface WorkTasksParams extends HomeLoopParams {}

/**
 * 打工赚元宝：
 * 1. 打工主页右上角「商城体力卡」+ 底部「滑动浏览」浮泡；
 * 2. 点「得体力」展开的「做任务赚体力」面板（看视频/看直播/集花）。
 */
export const workTasks = defineScript<WorkTasksParams>({
  async run(ctx): Promise<EntryResult> {
    return await runPhasedHomeTasks(ctx, {
      label: "打工赚元宝",
      isPanelPage: isWorkPanelPage,
      mainLabel: "主页（商城体力卡 / 滑动浏览）",
      mainHome: WORK_MAIN_HOME,
      panelLabel: "得体力任务面板",
      panelHome: WORK_PANEL_HOME,
      implementedKinds: IMPLEMENTED_KINDS,
    });
  },
});
