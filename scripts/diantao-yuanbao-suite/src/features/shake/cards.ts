import type { PageSnapshot, TaskSpec } from "../../common/types.js";
import { findBottomInlineBrowse, parseVerticalPanelTasks } from "../../common/panel-cards.js";
import { findInlineBrowse } from "../sign-in/cards.js";

const SHAKE_NOISE_RE =
  /做任务赚次数|摇一摇PK赚元宝|摇一摇赚元宝|PK\d+次|额外奖励|最高\d+|剩余次数|摇一摇开始|赚次数|去完成|去浏览|已完成|已领取|兑换|更多|规则|退款扣回|仅万豪新会员/;

/** 解析摇一摇赚元宝主页任务：底部「滑动浏览30秒」浮泡。 */
export function parseShakeMainTasks(snap: PageSnapshot): TaskSpec[] {
  const inline = findBottomInlineBrowse(snap, "shake") ?? findInlineBrowse(snap);
  if (!inline) return [];
  return [{ ...inline, key: `shake|${inline.key}` }];
}

/** 解析「做任务赚次数」面板当前可见任务卡。 */
export function parseShakePanelTasks(snap: PageSnapshot): TaskSpec[] {
  return parseVerticalPanelTasks(snap, {
    keyPrefix: "shake-panel",
    headerText: "做任务赚次数",
    headerOffset: 30,
    defaultTopRatio: 0.28,
    bottomRatio: 0.97,
    titleMaxChars: 26,
    titleMaxDx: 800,
    isNoise: (text) =>
      /^(?:[+＋\d]|[□○O]\s*[+＋]\d)/.test(text) || SHAKE_NOISE_RE.test(text),
  });
}
