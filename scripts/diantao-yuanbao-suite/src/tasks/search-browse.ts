import type { ScriptContext, ScreenNode } from "@pilot/script-sdk";
import type { BaseParams, PageSnapshot, TaskHome, TaskResult } from "../common/types.js";
import { cleanNodeText, nodeX, nodeY } from "../common/matcher.js";
import { applyGuards } from "../common/guard.js";
import { goBack, pollUntil, readFrame, settle, tapNode } from "../common/screen.js";
import { performSearchSubmit } from "../common/search-entry.js";
import {
  SEARCH_BROWSE_BAR_LABELS,
  SEARCH_BROWSE_MAX_ROUNDS,
  SEARCH_BROWSE_SUBMIT_LABELS,
  SEARCH_COLLECT_BAR_LABELS,
  SEARCH_FLOWER_INPUT_LABEL,
} from "../features/sign-in/words.js";
import { runBrowseCore } from "./browse.js";
import { runSearchFlower } from "./search-flower.js";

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

/**
 * 商品流顶部搜索框里的集花任务（真机 2026-12-17 魅族：「搜索并收集2朵花+100元宝」）。
 * 与浏览框同位置，但落地页是「搜索宝贝后收集N朵花」，须走 runSearchFlower 而非浏览。
 * 限制在页面顶部 35% 区域，避免误命中商品标题里的「收集」。
 */
export function findSearchCollectBar(snap: PageSnapshot): ScreenNode | null {
  const maxY = snap.height * 0.35;
  // 真机 OCR 有两种形态：① 整行一个节点「搜索并收集2朵花+100元宝」；
  // ② 2026-12-17 魅族真机把整行拆成单字节点「搜/索/并/收/集/2/朵/花/…」，逐节点 includes 永远不匹配。
  // 先走①，再按同一行（y 相近）把单字拼起来走②。
  const whole = snap.nodes.find((n) => {
    const t = n.text.replace(/\s/g, "");
    if (n.center.y > maxY) return false;
    return SEARCH_COLLECT_BAR_LABELS.some((label) => t.includes(label));
  });
  if (whole) return whole;

  return joinTopLineAndMatch(snap, maxY, (joined) =>
    SEARCH_COLLECT_BAR_LABELS.map((label) => joined.indexOf(label))
      .filter((idx) => idx >= 0)
      .sort((a, b) => a - b)[0] ?? -1,
  );
}

/**
 * 把页面顶部同一行（y 相近）的散字节点按 x 排序拼成整行文本，按 matcher 返回的命中位置，
 * 定位命中片段对应的原始节点并返回其合并节点（center 落在命中字串中点，可直接 tapNode）。
 * 真机 2026-12-17 魅族顶部框 OCR 拆字：搜(236) 索(279) 并(322) 收(366) 集(409) …
 * 每个字都是独立 ScreenNode，整行拼起来才认得出「搜索并收集」。
 */
function joinTopLineAndMatch(
  snap: PageSnapshot,
  maxY: number,
  hitIndex: (joined: string) => number,
): ScreenNode | null {
  // 只取顶部区域的短文本节点（单字/数字/符号），排除整行、商品长标题、图片文件名。
  const top = snap.nodes
    .filter((n) => nodeY(n) <= maxY && cleanNodeText(n).length <= 4 && cleanNodeText(n).length > 0)
    .sort((a, b) => nodeY(a) - nodeY(b));
  if (top.length === 0) return null;

  // 按 y 聚成行：相邻节点 y 差 <= 20px 视为同一行（真机拆字 y 均为 191）。
  const rows: ScreenNode[][] = [];
  for (const node of top) {
    const row = rows.find((r) => Math.abs(nodeY(r[0]) - nodeY(node)) <= 20);
    if (row) row.push(node);
    else rows.push([node]);
  }

  for (const row of rows) {
    row.sort((a, b) => nodeX(a) - nodeX(b));
    const joined = row.map((n) => cleanNodeText(n)).join("");
    const start = hitIndex(joined);
    if (start < 0) continue;
    // 找到命中片段覆盖的节点（按累计字符长度），用它们的 bounds 合成一个可点击节点。
    const matched: ScreenNode[] = [];
    const labelLen = 5; // 「搜索并收集」等标签长度；多标签时不足 5 也覆盖到
    let cursor = 0;
    for (const node of row) {
      const len = cleanNodeText(node).length;
      if (cursor + len > start && cursor < start + labelLen) matched.push(node);
      cursor += len;
    }
    if (matched.length === 0) return row[0];
    const left = Math.min(...matched.map((n) => n.bounds[0]));
    const right = Math.max(...matched.map((n) => n.bounds[2]));
    const bot = Math.max(...matched.map((n) => n.bounds[3]));
    const topY = Math.min(...matched.map((n) => n.bounds[1]));
    return {
      ...matched[0],
      text: joined,
      bounds: [left, topY, right, bot],
      center: { x: (left + right) / 2, y: (topY + bot) / 2 },
    };
  }
  return null;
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
    if (guard === "stop") {
      return { ...base, reason: "命中风控限制，已停止", evidence: "搜索浏览期间命中风控限制，已停止" };
    }
    if (guard === "handled") {
      snap = await readFrame(ctx);
    }

    // 2026-12-17 魅族真机：平台把顶部浏览框换成了「搜索并收集2朵花」。
    // 点进去落地页仍是「搜索宝贝后收集N朵花」，复用 runSearchFlower 走集花流程；
    // 做完一轮 goBack 回商品流，再看顶部框是否还在（与浏览轮次同样的循环结构）。
    const collectBar = findSearchCollectBar(snap);
    if (collectBar) {
      ctx.log.info(`做第 ${round + 1} 轮「搜索并收集花朵」`, {});
      const flowerResult = await runSearchFlower(
        ctx,
        {
          key: "search-flower|topbar",
          title: collectBar.text.trim(),
          titleNode: collectBar,
          kind: "search-flower",
          seconds: 120,
          needsClick: true,
        },
        snap,
        home,
      );
      if (flowerResult.reason === "命中风控限制，已停止") {
        return { ...base, reason: flowerResult.reason, evidence: flowerResult.evidence || flowerResult.reason };
      }
      if (!flowerResult.rewardSeen) {
        ctx.log.decide("这一轮顶部集花未获得奖励", "不再重复，避免重复循环");
        base.evidence = flowerResult.evidence || "顶部集花未读到发奖信号";
        break;
      }
      completed += 1;
      await goBack(ctx, "顶部集花一轮结束，从结果页回商品流");
      await settle(ctx, 1000);
      continue;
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
    if (result.reason === "命中风控限制，已停止") {
      return { ...base, reason: "命中风控限制，已停止", evidence: result.evidence || "命中风控限制，已停止" };
    }
    if (!result.rewardSeen) {
      ctx.log.decide("这一轮搜索浏览未获得奖励", "不再重复，避免重复循环");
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
