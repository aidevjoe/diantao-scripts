import type { PageSnapshot, TaskSpec } from "../../common/types.js";
import { findBottomInlineBrowse, parseVerticalPanelTasks } from "../../common/panel-cards.js";
import { findInlineBrowse } from "../sign-in/cards.js";

const WALK_NOISE_RE =
  /做任务赚步数|走路赚元宝|连走\d+天|大礼包|第\d+天|明天|得福利|随机任务|抢先看|去完成|去浏览|已完成|已领取|兑换|规则/;

/** 解析走路赚元宝主页任务：底部「滑动浏览30秒」浮泡。 */
export function parseWalkMainTasks(snap: PageSnapshot): TaskSpec[] {
  const inline = findBottomInlineBrowse(snap, "walk") ?? findInlineBrowse(snap);
  if (!inline) return [];
  return [{ ...inline, key: `walk|${inline.key}` }];
}

/** 解析「做任务赚步数」面板当前可见任务卡。 */
export function parseWalkPanelTasks(snap: PageSnapshot): TaskSpec[] {
  return parseVerticalPanelTasks(snap, {
    keyPrefix: "walk-panel",
    headerText: "做任务赚步数",
    headerOffset: 30,
    defaultTopRatio: 0.3,
    bottomRatio: 0.97,
    titleMaxChars: 26,
    titleMaxDx: 800,
    isNoise: (text) =>
      /^[+＋\d]/.test(text) || /^文[+＋]\d/.test(text) || WALK_NOISE_RE.test(text),
  });
}
