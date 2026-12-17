import type { TaskResult, TaskRunner } from "../common/types.js";
import { PAGE_TRANSITION_CHECKS, PAGE_TRANSITION_INTERVAL_MS } from "../common/config.js";
import { readFrame, tapNode, waitUntilLeftPage } from "../common/screen.js";
import { applyGuards } from "../common/guard.js";
import { performSearchSubmit } from "../common/search-entry.js";
import {
  SEARCH_BROWSE_SUBMIT_LABELS,
  SEARCH_FLOWER_INPUT_LABEL,
  SEARCH_FLOWER_KEYBOARD_WORDS,
  SEARCH_FLOWER_KEYWORD,
} from "../features/sign-in/words.js";
import { runBrowseCore } from "./browse.js";

/**
 * 「搜索宝贝后浏览45秒」任务卡执行器（面板里解析出来的卡片，非商品流顶部框）。
 * 点卡标题 → 点落地页大搜索框唤起键盘 → 输入中性词 → 提交 → 在结果页浏览到发奖。
 */
export const runSearchBrowseCard: TaskRunner = async (ctx, task, _before, home) => {
  const resultBase: TaskResult = {
    ok: false,
    kind: "search-browse",
    title: task.title,
    evidence: "",
  };

  const entry = task.titleNode ?? task.action;
  if (task.needsClick && entry) {
    await tapNode(ctx, entry, "点击「搜索宝贝后浏览45秒」任务卡进入搜索页");
  }

  let snap = ctx.params.dryRun
    ? await readFrame(ctx)
    : await waitUntilLeftPage(ctx, (s) => home.isHome(s), {
        checks: PAGE_TRANSITION_CHECKS,
        intervalMs: PAGE_TRANSITION_INTERVAL_MS,
      });

  const guard = await applyGuards(ctx, snap);
  if (guard === "stop") return { ...resultBase, reason: "命中风控限制，已停止" };
  if (guard === "handled") snap = await readFrame(ctx);

  snap = await performSearchSubmit(ctx, snap, {
    isFocused: (s) => {
      const box = s.find(SEARCH_FLOWER_INPUT_LABEL);
      if (box && box.center.y <= s.height * 0.25) return true;
      return SEARCH_FLOWER_KEYBOARD_WORDS.some((w) => s.has(w));
    },
    submitLabels: SEARCH_BROWSE_SUBMIT_LABELS,
    submitLogText: "点搜索按钮提交，进搜索结果页",
  });

  if (ctx.signal.aborted) return { ...resultBase, reason: "收到中止信号" };

  const browseTask = { ...task, needsClick: false, kind: "browse" as const };
  const browseResult = await runBrowseCore(ctx, browseTask, snap, home, { skipBackToTop: true });
  return {
    ...browseResult,
    kind: "search-browse",
    title: task.title,
    evidence: browseResult.evidence
      ? `先搜索「${SEARCH_FLOWER_KEYWORD}」再浏览；${browseResult.evidence}`
      : `先搜索「${SEARCH_FLOWER_KEYWORD}」再浏览`,
  };
};
