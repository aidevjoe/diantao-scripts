import type { PageSnapshot, TaskSpec } from "../../common/types.js";
import { parseVerticalPanelTasks } from "../../common/panel-cards.js";

const DRAMA_NOISE_RE =
  /看短剧|解锁短剧|做任务得元宝|连续签到|明日再来|明日领|第\d+天|兑红包|价值|规则|提醒|猜你喜欢|去完成|已完成|已领取/;

/** 解析「看短剧赚元宝」面板当前可见任务卡。 */
export function parseDramaTasks(snap: PageSnapshot): TaskSpec[] {
  return parseVerticalPanelTasks(snap, {
    keyPrefix: "drama",
    headerText: "做任务得元宝",
    headerOffset: 10,
    defaultTopRatio: 0.48,
    bottomRatio: 0.96,
    titleMaxChars: 26,
    // 平板 1600 宽下标题到右侧「去完成」按钮约 845~906px，800 会让按按钮配对全落空。
    titleMaxDx: 1100,
    isNoise: (text) => /^[+＋\d]/.test(text) || DRAMA_NOISE_RE.test(text),
  });
}
