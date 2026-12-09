import type { ScriptContext } from "@pilot/script-sdk";
import type { PageSnapshot, TaskResult, TaskRunner } from "../common/types.js";
import { PAGE_TRANSITION_CHECKS, PAGE_TRANSITION_INTERVAL_MS } from "../common/config.js";
import { pollUntil, readFrame, tapNode, waitUntilLeftPage } from "../common/screen.js";
import { applyGuards } from "../common/guard.js";
import { performSearchSubmit } from "../common/search-entry.js";
import {
  FLOWER_DONE_WORDS,
  FLOWER_PAGE_WORDS,
  SEARCH_FLOWER_KEYBOARD_WORDS,
  SEARCH_FLOWER_LANDING_WORDS,
  SEARCH_FLOWER_SUBMIT_LABELS,
} from "../features/sign-in/words.js";
import { runFlower } from "./flower.js";

/** 还在搜索落地页（任务卡标题 + 搜索领元宝），尚未进结果页。 */
function onLanding(snap: PageSnapshot): boolean {
  return SEARCH_FLOWER_LANDING_WORDS.some((w) => snap.has(w));
}

/**
 * 必须是真正的集花收集页，不能只看「集花领」——聚焦后的搜索页标题「集花领68元宝奖励」也含这三个字，
 * 若在这里就把帧交给 runFlower，它会在搜索页上找「点我收集」并瞎滑。
 */
function onFlowerCollection(snap: PageSnapshot): boolean {
  return (
    FLOWER_PAGE_WORDS.some((w) => w !== "集花领" && snap.has(w)) ||
    snap.has("点我收集") ||
    FLOWER_DONE_WORDS.some((w) => snap.has(w))
  );
}

/**
 * 「搜索宝贝后收集N朵花」真机流程：
 * 点标题 → 点落地页大搜索框「输入想买的商品」→ 顶部输入框自动聚焦、键盘弹出 →
 * 输入中性词 → 按回车（或点「搜索」）→ 进集花收集页 → 点「点我收集」直到「已发奖」。
 */
export const runSearchFlower: TaskRunner = async (ctx, task, before, home) => {
  const resultBase: TaskResult = { ok: false, kind: "search-flower", title: task.title, evidence: "" };

  const entry = task.titleNode ?? task.action;
  if (task.needsClick && entry) {
    await tapNode(ctx, entry, "点击任务卡标题进入搜索收集页");
  }

  let snap = ctx.params.dryRun
    ? await readFrame(ctx)
    : await waitUntilLeftPage(ctx, (s) => home.isHome(s), {
        checks: PAGE_TRANSITION_CHECKS,
        intervalMs: PAGE_TRANSITION_INTERVAL_MS,
      });

  const guard0 = await applyGuards(ctx, snap);
  if (guard0 === "captcha") return { ...resultBase, reason: "验证码停手" };
  if (guard0 === "handled") snap = await readFrame(ctx);
  if (FLOWER_DONE_WORDS.some((w) => snap.has(w))) {
    return { ...resultBase, ok: true, rewardSeen: true, evidence: "进搜索页前已发奖" };
  }

  snap = await performSearchSubmit(ctx, snap, {
    isLandingReady: onLanding,
    isFocused: (s) => SEARCH_FLOWER_KEYBOARD_WORDS.some((w) => s.has(w)),
    submitLabels: SEARCH_FLOWER_SUBMIT_LABELS,
    submitLogText: "点「领元宝」提交搜索，进入集花页",
  });

  if (ctx.signal.aborted) return { ...resultBase, reason: "收到中止信号" };

  if (!ctx.params.dryRun) {
    const flower = await pollUntil(ctx, onFlowerCollection, {
      timeoutMs: 8000,
      intervalMs: 600,
      maxFrames: 14,
    });
    snap = flower.snap;
    ctx.log.decide(
      flower.matched ? "进入集花页" : "还没识别到集花页",
      "看到「点我收集」或「已发奖」等字样才算进入",
      { texts: snap.nodes.slice(0, 12).map((n) => n.text) },
    );
  }

  const collectTask = { ...task, needsClick: false };
  const collectResult = await runFlower(ctx, collectTask, before, home);
  if (collectResult.ok || collectResult.rewardSeen) return collectResult;
  return {
    ...resultBase,
    ok: false,
    evidence: collectResult.evidence || "搜索后未见集花发奖证据",
    reason: collectResult.reason,
  };
};
