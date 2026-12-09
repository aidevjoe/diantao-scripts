import type { ScriptContext, ScreenNode } from "@pilot/script-sdk";
import type { BaseParams, PageSnapshot, TaskHome, TaskResult } from "../common/types.js";
import { applyGuards } from "../common/guard.js";
import { goBack, pollUntil, readFrame, settle, tapNode } from "../common/screen.js";
import { performSearchSubmit } from "../common/search-entry.js";
import {
  SEARCH_BROWSE_BAR_LABELS,
  SEARCH_BROWSE_MAX_ROUNDS,
  SEARCH_BROWSE_SUBMIT_LABELS,
  SEARCH_FLOWER_INPUT_LABEL,
} from "../features/sign-in/words.js";
import { runBrowseCore } from "./browse.js";

/**
 * 顶部搜索框任务节点。
 * 真机整行 OCR：「搜素宝贝后浏览45秒+100元宝 领元宝」/「搜索宝贝后刘览45秒+100元宝!」，
 * 用稳定片段组合判定：「宝贝后」+「45秒」+「元宝」，且限制在页面顶部搜索框区域。
 */
export function findSearchBrowseBar(snap: PageSnapshot): ScreenNode | null {
  return (
    snap.nodes.find((n) => {
      const t = n.text.replace(/\s/g, "");
      if (n.center.y > snap.height * 0.35) return false;
      if (SEARCH_BROWSE_BAR_LABELS.some((label) => t.includes(label))) return true;
      const hasBaoBei = t.includes("宝贝后");
      const hasBrowse = t.includes("浏览") || t.includes("刘览");
      const has45 = /4\s*5\s*秒/.test(t);
      const hasReward = t.includes("元宝") || t.includes("金币");
      return hasBaoBei && hasBrowse && has45 && hasReward;
    }) ?? null
  );
}

/** 聚焦页：顶部输入框已出现（点大框之后才有），此时输入才落在正确页面。 */
function onFocusedSearch(snap: PageSnapshot): boolean {
  return snap.has(SEARCH_FLOWER_INPUT_LABEL) || snap.has("搜素领元宝") || snap.has("搜索领元宝");
}

/**
 * 做一轮搜索浏览。调用前停在商品流、顶部搜索框挂着任务。
 * 返回后在结果页（由调用方回商品流判断下一轮）。
 */
async function doOneRound<T extends BaseParams>(
  ctx: ScriptContext<T>,
  bar: ScreenNode,
  home: TaskHome,
): Promise<TaskResult> {
  await tapNode(ctx, bar, "点商品流顶部「搜索宝贝后浏览45秒」任务框");
  const landed = await pollUntil(
    ctx,
    (s) => s.has(SEARCH_FLOWER_INPUT_LABEL) || s.has("搜素领元宝") || s.has("搜索领元宝"),
    { timeoutMs: 8000, intervalMs: 500, maxFrames: 16 },
  );

  const snap = await performSearchSubmit(ctx, landed.snap, {
    isFocused: onFocusedSearch,
    submitLabels: SEARCH_BROWSE_SUBMIT_LABELS,
    submitLogText: "点搜索按钮提交，进搜索结果页",
  });

  const browseTask = {
    key: "search-browse|round",
    title: "搜索宝贝后浏览45秒",
    kind: "browse" as const,
    seconds: 45,
    needsClick: false,
  };
  return await runBrowseCore(ctx, browseTask, snap, home, { skipBackToTop: true });
}

/**
 * 反复做「搜索宝贝后浏览45秒」直到商品流顶部搜索框不再挂这个任务。
 * 供 browse 执行器在完成后、回顶部之前调用。
 */
export async function runSearchBrowseLoop<T extends BaseParams>(
  ctx: ScriptContext<T>,
  home: TaskHome,
): Promise<TaskResult> {
  const base: TaskResult = {
    ok: false,
    kind: "browse",
    title: "搜索宝贝后浏览45秒",
    evidence: "",
  };
  let completed = 0;
  for (let round = 0; round < SEARCH_BROWSE_MAX_ROUNDS && !ctx.signal.aborted; round += 1) {
    let snap = await readFrame(ctx);
    const guard = await applyGuards(ctx, snap);
    if (guard === "captcha") {
      return { ...base, reason: "验证码停手", evidence: "搜索浏览期间出现验证码，已停手" };
    }
    if (guard === "handled") {
      snap = await readFrame(ctx);
    }

    const bar = findSearchBrowseBar(snap);
    if (!bar) {
      const topNodes = snap.nodes
        .filter((n) => n.center.y <= snap.height * 0.3 && n.text.trim())
        .sort((a, b) => a.center.y - b.center.y)
        .slice(0, 14)
        .map((n) => `${n.text.trim().slice(0, 22)}@${Math.round(n.center.y)}`);
      ctx.log.decide("顶部搜索框的浏览任务没了", `已做 ${completed} 轮；完成后顶部节点: ${topNodes.join(" | ") || "(无)"}`);
      break;
    }
    ctx.log.info(`做第 ${round + 1} 轮「搜索宝贝后浏览45秒」`, {});
    const result = await doOneRound(ctx, bar, home);
    if (result.reason === "验证码停手") {
      return { ...base, reason: "验证码停手", evidence: result.evidence || "验证码停手" };
    }
    if (!result.rewardSeen) {
      ctx.log.decide("这一轮搜索浏览没拿到奖励", "不再重复，避免空转");
      base.evidence = "搜索浏览未读到完成信号";
      break;
    }
    completed += 1;
    await goBack(ctx, "搜索浏览一轮结束，从结果页回商品流");
    await settle(ctx, 1000);
  }
  return {
    ...base,
    ok: completed > 0,
    rewardSeen: completed > 0,
    evidence: base.evidence || `搜索浏览完成 ${completed} 轮`,
  };
}
