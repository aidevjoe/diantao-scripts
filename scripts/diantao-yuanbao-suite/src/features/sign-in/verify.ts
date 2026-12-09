import type { PageSnapshot, TaskHome, TaskResult, TaskSpec } from "../../common/types.js";
import { isTargetApp } from "../../common/config.js";
import { isOnHomeRoute } from "../../common/navigation.js";
import { REWARD_DONE_WORDS } from "./words.js";

/**
 * 核验任务是否完成。
 *
 * 完成只看执行器读到的现场证据（发奖文案 / 计够次数 / 页面明示完成）并确认回到宿主页，
 * 不用角标 (N/M) 增长判定——真机上角标会延迟、归零，不能当完成依据。
 * 「还有没有任务可做」由入口每轮实时重读宿主页任务列表判断，与本函数无关。
 */
export function verifyTask(
  task: TaskSpec,
  before: PageSnapshot,
  after: PageSnapshot,
  result: TaskResult,
  home: TaskHome,
): boolean {
  if (!isTargetApp(after.packageName)) return false;

  // 集花（含「搜索宝贝并收集花朵」）以「已发奖」为唯一完成信号。
  // 浏览类（页内浮泡任务）执行时页面始终停在宿主页的商品流里，不读任务列表页，
  // 角标到顶 / 页面明示完成就是硬证据；要求 home.isHome(after) 会把已做完的任务
  // 误判成未完成，进而触发归位返回——用户看到的就是"做一半突然退出"。
  if (
    task.kind === "flower" ||
    task.kind === "search-flower" ||
    task.kind === "browse" ||
    task.kind === "browse-detail" ||
    // 「搜索宝贝后浏览45秒」执行器内部复用 browse 核心、做完停在搜索结果页的商品流，
    // 不回任务面板。漏掉这个 kind 会落到末尾的 isOnHomeRoute 分支被判未完成，
    // 主循环返回面板重做同一任务（真机常见连续重做后卡在退出挽留弹窗）。
    task.kind === "search-browse"
  ) {
    return Boolean(result.rewardSeen) || result.evidence.includes("已发奖");
  }

  // 商城体力卡：执行器已确认滑满浮标并退回打工页，rewardSeen 即硬证据。
  // 不再要求页面角标增长——体力数字在页头、浮标做完那几帧常读不到。
  if (task.kind === "mall-energy") {
    return Boolean(result.rewardSeen);
  }

  // 视频 / 直播：认执行器证据 + 回到导航路径任一站，不看角标增长。
  // 真机做完返回一层常先落在打工主页（面板的上游站），由 ensureHome 继续推进到面板；
  // 若这里仍死认 home.isHome（面板），会把已完成的任务判未完成，主循环反复重试同一项。
  return Boolean(result.rewardSeen || result.ok) && isOnHomeRoute(home, after);
}

/** 页面自述的奖励文案是否出现。 */
export function hasRewardDoneText(snap: PageSnapshot): boolean {
  return REWARD_DONE_WORDS.some((w) => snap.has(w));
}
