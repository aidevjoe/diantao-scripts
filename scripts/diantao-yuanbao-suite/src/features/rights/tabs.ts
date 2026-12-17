import type { ScreenNode, ScriptContext } from "@pilot/script-sdk";
import type { BaseParams, PageSnapshot } from "../../common/types.js";
import { cleanNodeText, nodeHeight, nodeY } from "../../common/matcher.js";
import { settle, tapNode } from "../../common/screen.js";
import { RIGHTS_QUICK_TAB, RIGHTS_TABS } from "../sign-in/words.js";

/** tab 行固定在页头下方；真机 1080x2348 时 y≈317，占屏高 13.5%。 */
const TAB_TOP_RATIO = 0.2;

/** 找顶部 tab 节点；OCR 把选中 tab 的图标读成前缀时仍用包含匹配。 */
function findTopTab(snap: PageSnapshot, label: string): ScreenNode | null {
  return (
    snap.nodes.find((n) => cleanNodeText(n).includes(label) && nodeY(n) <= snap.height * TAB_TOP_RATIO) ??
    null
  );
}

function isTabSelectedByPrefix(node: ScreenNode, label: string): boolean {
  return cleanNodeText(node).indexOf(label) > 0;
}

/**
 * 当前是否停在「快速领」tab。
 *
 * 优先级：选中图标前缀 > tab 节点高度（选中项的白底抬起更高）> 页面内容标记。
 * 全部只是保守回退，未读取到就返回 false，由 ensureQuickTab 点一次再确认。
 */
export function isQuickTabActive(snap: PageSnapshot): boolean {
  const tabs = RIGHTS_TABS.map((label) => ({ label, node: findTopTab(snap, label) }));
  const quick = tabs.find((t) => t.label === RIGHTS_QUICK_TAB)?.node ?? null;
  if (!quick) return false;

  const prefixed = tabs.find((t) => t.node && isTabSelectedByPrefix(t.node, t.label));
  if (prefixed) return prefixed.label === RIGHTS_QUICK_TAB;

  const quickHeight = nodeHeight(quick);
  const otherHeights = tabs
    .filter((t) => t.label !== RIGHTS_QUICK_TAB && t.node)
    .map((t) => nodeHeight(t.node as ScreenNode));
  if (otherHeights.length > 0) {
    const maxOther = Math.max(...otherHeights);
    if (quickHeight >= maxOther + 3) return true;
    if (maxOther >= quickHeight + 3) return false;
  }

  // 图标前缀和高度都读不准时，用 tab 下独有的内容回退。
  if (snap.has("已签到") || snap.has("第1单") || snap.has("第2单") || snap.has("第3单")) return false;
  if (snap.has("查看更多") || snap.has("看直播") || snap.has("看视频") || snap.has("元宝商城下单")) return true;
  return false;
}

/**
 * 归位后先确保停在「快速领」tab：偶尔进页会落在「签到领」。
 * tab 节点被横滑收纳时，在 tab 行做一次水平滑动再找；最多 4 轮避免死循环。
 */
export async function ensureQuickTab<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
): Promise<PageSnapshot> {
  let current = snap;
  let switched = false;
  for (let i = 0; i < 4 && !ctx.signal.aborted; i += 1) {
    if (isQuickTabActive(current)) return current;

    const tab = findTopTab(current, RIGHTS_QUICK_TAB);
    if (tab) {
      if (!switched) {
        ctx.log.decide("当前不在快速领，先切到快速领", "任务列表只在快速领 tab");
        switched = true;
      }
      await tapNode(ctx, tab, `切到「${RIGHTS_QUICK_TAB}」tab`);
      current = await settle(ctx, 600);
      continue;
    }

    const anyTab = RIGHTS_TABS.map((label) => findTopTab(current, label)).find(Boolean);
    if (anyTab) {
      const y = Math.round(nodeY(anyTab as ScreenNode));
      const x1 = Math.round(current.width * 0.78);
      const x2 = Math.round(current.width * 0.22);
      ctx.log.debug("横滑 tab 栏找「快速领」", { from: [x1, y], to: [x2, y] });
      if (!ctx.params.dryRun) await ctx.device.swipe(x1, y, x2, y, 0.35);
      current = await settle(ctx, 450);
      continue;
    }
    current = await settle(ctx, 400);
  }
  return current;
}
