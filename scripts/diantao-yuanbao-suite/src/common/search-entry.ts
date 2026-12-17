import type { ScriptContext, ScreenNode } from "@pilot/script-sdk";
import type { BaseParams, PageSnapshot } from "./types.js";
import { inputText, pollUntil, pressKey, readFrame, settle, tapNode, tapRatio } from "./screen.js";
import {
  SEARCH_FLOWER_EMPTY_TOAST,
  SEARCH_FLOWER_INPUT_LABEL,
  SEARCH_FLOWER_KEYWORD,
} from "../features/sign-in/words.js";

export interface SearchSubmitOptions {
  /** 落地页输入框稳定出现时的附加判定（如 search-flower 需要同时满足 onLanding） */
  isLandingReady?(snap: PageSnapshot): boolean;
  /** 聚焦页判定（点大框后键盘弹出 / 输入框上移） */
  isFocused(snap: PageSnapshot): boolean;
  /** 精确匹配提交按钮的候选文案 */
  submitLabels: readonly string[];
  /** 搜索关键词，默认 SEARCH_FLOWER_KEYWORD */
  keyword?: string;
  /** 提交按钮的描述文案 */
  submitLogText?: string;
}

function findExactSubmit(snap: PageSnapshot, labels: readonly string[]): ScreenNode | null {
  return snap.nodes.find((n) => labels.some((label) => n.text.trim() === label)) ?? null;
}

/**
 * 通用搜索落地页交互：等待落地页稳定 → 点大搜索框唤起键盘 → 等聚焦 → 输入中性词 → 点提交或回车 → 空提交回退重试。
 * 统一响应 `ctx.signal.aborted` 与 `ctx.params.dryRun`，避免各搜索任务重复编写且漏掉保护。
 */
export async function performSearchSubmit<T extends BaseParams>(
  ctx: ScriptContext<T>,
  initialSnap: PageSnapshot,
  options: SearchSubmitOptions,
): Promise<PageSnapshot> {
  const keyword = options.keyword ?? SEARCH_FLOWER_KEYWORD;
  const isReady = (s: PageSnapshot) =>
    s.has(SEARCH_FLOWER_INPUT_LABEL) && (options.isLandingReady ? options.isLandingReady(s) : true);

  let snap = initialSnap;
  if (!ctx.params.dryRun) {
    // 连续两帧稳定出现输入框才认进入落地页，避免淡入动画中途点空。
    let stable = 0;
    for (let i = 0; i < 12 && !ctx.signal.aborted; i += 1) {
      const frame = await readFrame(ctx);
      stable = isReady(frame) ? stable + 1 : 0;
      snap = frame;
      if (stable >= 2) break;
      await ctx.sleep(500);
    }
  }
  if (ctx.signal.aborted) return snap;

  if (isReady(snap)) {
    const input = snap.find(SEARCH_FLOWER_INPUT_LABEL);
    if (input) {
      await tapNode(ctx, input, "点落地页「输入想买的商品」大搜索框，唤起键盘");
    } else {
      ctx.log.decide("未识别到搜索框", "按屏幕中间位置点击主搜索框", {
        texts: snap.nodes.slice(0, 12).map((n) => n.text),
      });
      await tapRatio(ctx, 0.5, 0.5, snap, "点落地页大搜索框");
    }
    if (!ctx.params.dryRun) {
      await pollUntil(ctx, options.isFocused, { timeoutMs: 8000, intervalMs: 500, maxFrames: 16 });
    }
  }
  if (ctx.signal.aborted) return snap;

  await inputText(ctx, keyword, "向聚焦输入框输入中性词");
  if (!ctx.params.dryRun) {
    await ctx.sleep(700);
    snap = await readFrame(ctx);
    const submit = findExactSubmit(snap, options.submitLabels);
    if (submit) {
      await tapNode(ctx, submit, options.submitLogText ?? "点搜索按钮提交，进搜索结果页");
    } else {
      await pressKey(ctx, "return", "未找到提交按钮，改用回车提交");
    }
    snap = await settle(ctx, 1800);
    if (snap.has(SEARCH_FLOWER_EMPTY_TOAST)) {
      ctx.log.decide("搜索内容为空，重试一次", "按回车重新提交");
      await pressKey(ctx, "return", "空提交回退重试");
      snap = await settle(ctx, 1500);
    }
  }

  return snap;
}
