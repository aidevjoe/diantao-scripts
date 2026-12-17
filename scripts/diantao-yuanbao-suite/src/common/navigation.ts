import type { ScriptContext, ScreenNode } from "@pilot/script-sdk";
import {
  APP_PACKAGE,
  isTargetApp,
  NAV_CLICK_TOLERANCE,
  NAV_DOWN_LIMIT,
  NAV_MAX_ROUNDS,
  NAV_STABLE_CHECKS,
  NAV_STABLE_INTERVAL_MS,
  NAV_UP_LIMIT,
} from "./config.js";
import { BOTTOM_TAB_Y_RATIO, HOME_CENTER_ENTRY_LABELS, HOME_RECOMMEND_TAB } from "../features/sign-in/words.js";
import { findHomeTopTab } from "../features/drama/nav.js";
import { findBottomTab, findTitleEntry, isNearPoint } from "./matcher.js";
import { goBack, pageFingerprint, readFrame, settle, swipeRatio, swipeUp, tapNode, tryConfirmLeaveDialog, tryTapHeaderBackButton } from "./screen.js";
import { applyGuards } from "./guard.js";
import type { BaseParams, NavStop, PageSnapshot, TaskHome } from "./types.js";
import { inGoldCenter, isDiantaoHome, isDramaFeedPage } from "./page-detect.js";

/**
 * 任务收尾返回时的"到位"判据：落在宿主页或导航路径上任意一站都算到位。
 *
 * 真机常见问题：任务（如看直播）从面板进入，做完返回一层常先落在打工主页（route 中间站），
 * 而 home.isHome 只认最终宿主页（面板），于是继续 goBack 退到元宝中心、首页，
 * 首页信息流还在刷新，越退越远。其实退到任一 route 站就已回到可归位状态，
 * 交给 ensureHome 从那一站沿 route 推进到面板即可，不该继续退。
 */
export function isOnHomeRoute<T extends BaseParams>(home: TaskHome, snap: PageSnapshot): boolean {
  return home.isHome(snap) || home.route.some((stop) => stop.isHere(snap));
}

/** 当前帧落在路径的哪一 standing point 上：从后往前找，最深的一站优先。 */
function matchedStopIndex(snap: PageSnapshot, route: readonly NavStop[]): number {
  for (let i = route.length - 1; i >= 0; i -= 1) {
    if (route[i].isHere(snap)) return i;
  }
  return -1;
}

/** 解析当前站的入口节点：优先站点自定义查找，缺省走通用标题匹配。 */
function locateStopEntry(snap: PageSnapshot, stop: NavStop): ScreenNode | null {
  return stop.findEntry ? stop.findEntry(snap) : findTitleEntry(snap, stop.entryLabels);
}

/** 点击这一站的入口，等页面稳定后返回新帧。 */
async function tapStopEntry<T extends BaseParams>(
  ctx: ScriptContext<T>,
  entry: ScreenNode,
  stop: NavStop,
  home: TaskHome,
  fromIndex: number,
): Promise<PageSnapshot> {
  await tapNode(ctx, entry, `${home.label}路径「${stop.label}」→ 下一站`);
  let current: PageSnapshot | null = null;
  for (let c = 0; c < NAV_STABLE_CHECKS; c += 1) {
    current = await settle(ctx, NAV_STABLE_INTERVAL_MS);
    if (home.isHome(current) || routeAdvanced(ctx, current, home, fromIndex)) break;
  }
  return current ?? (await readFrame(ctx));
}

/**
 * 是否前进到了路径中更靠后的一站（或任务面）。
 * 用于点击入口后确认跳转成功，避免动画中间帧误判。
 */
function routeAdvanced<T extends BaseParams>(
  _ctx: ScriptContext<T>,
  snap: PageSnapshot,
  home: TaskHome,
  fromIndex: number,
): boolean {
  if (home.isHome(snap)) return true;
  const index = matchedStopIndex(snap, home.route);
  return index > fromIndex;
}

/**
 * 沿路径逐站推进：当前帧站在第 i 站就点第 i 站的入口前进到 i+1 站，
 * 最后一路走到 `home.isHome` 为真的任务面。
 *
 * 单站路径（签到/睡觉）等价于原来的"元宝中心点一次入口"；多站路径（打工/看短剧）
 * 会逐站推进直到最终任务面。
 */
async function advanceRoute<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  clicked: Array<{ x: number; y: number }>,
  allowSweep: boolean,
  home: TaskHome,
): Promise<{ done: boolean; snap: PageSnapshot }> {
  let current = snap;
  // 逐站推进的上限：每站一次点击 + 一次落脚确认，给足冗余但不能无限循环。
  const maxSteps = home.route.length + 1;
  for (let step = 0; step < maxSteps && !ctx.signal.aborted; step += 1) {
    if (home.isHome(current)) return { done: true, snap: current };

    const index = matchedStopIndex(current, home.route);
    if (index < 0) return { done: false, snap: current };
    const stop = home.route[index];

    const entry = locateStopEntry(current, stop);
    if (entry && !isNearPoint(entry.center, clicked, NAV_CLICK_TOLERANCE)) {
      clicked.push(entry.center);
      ctx.log.decide(`沿路径推进：${stop.label}`, `第 ${index + 1}/${home.route.length} 站`);
      current = await tapStopEntry(ctx, entry, stop, home, index);
      continue;
    }

    // 当前节点未识别到入口：长列表站点允许上下滑动查找一次。
    if (allowSweep && stop.sweep) {
      ctx.log.decide(`在「${stop.label}」翻找入口`, `本帧未识别到，上下滑动查找「${stop.entryLabels.join("/")}」`);
      const swiped = await sweepStopForEntry(ctx, current, clicked, stop, home, index);
      if (swiped.found) {
        current = swiped.snap;
        continue;
      }
      current = swiped.snap;
      ctx.log.decide(`「${stop.label}」翻完未找到入口`, "当前节点未找到入口，切换其他路径");
    }
    return { done: home.isHome(current), snap: current };
  }
  return { done: home.isHome(current), snap: current };
}

/** 向下滑动（内容下移 = 看列表上方），把页面翻回顶部。 */
async function swipeDown<T extends BaseParams>(ctx: ScriptContext<T>, snap: PageSnapshot): Promise<void> {
  const x = Math.round(snap.width * 0.5);
  await swipeRatio(ctx, x, Math.round(snap.height * 0.26), Math.round(snap.height * 0.77), 0.45, "向下翻回列表顶部");
}

/**
 * 在长列表站点翻找出入口：先向下翻回顶部，再一路向上扫到尾。
 * 真机教训：元宝中心入口卡位置固定（打工卡在列表下半），若当前停在列表中段，
 * 只向上翻会错过上半、只向下翻会错过下半；双向扫才能可靠找到。
 */
async function sweepStopForEntry<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  clicked: Array<{ x: number; y: number }>,
  stop: NavStop,
  home: TaskHome,
  fromIndex: number,
): Promise<{ found: boolean; snap: PageSnapshot }> {
  let current = snap;
  const tryEntry = async (): Promise<boolean> => {
    const entry = locateStopEntry(current, stop);
    if (!entry || isNearPoint(entry.center, clicked, NAV_CLICK_TOLERANCE)) return false;
    clicked.push(entry.center);
    current = await tapStopEntry(ctx, entry, stop, home, fromIndex);
    return true;
  };
  if (await tryEntry()) return { found: true, snap: current };

  // ① 先向下翻回顶部；翻出本站点就停，绝不把页面滑到商品流去。
  for (let i = 0; i < NAV_UP_LIMIT; i += 1) {
    if (ctx.signal.aborted || !stop.isHere(current)) break;
    await swipeDown(ctx, current);
    current = await settle(ctx, 450);
    if (await tryEntry()) return { found: true, snap: current };
  }
  // ② 再从顶部一路向上扫到尾，同样离开本站点就停。
  let lastFingerprint = pageFingerprint(current);
  let stagnant = 0;
  for (let i = 0; i < NAV_UP_LIMIT + NAV_DOWN_LIMIT; i += 1) {
    if (ctx.signal.aborted || !stop.isHere(current)) break;
    if (stagnant >= 2) break;
    await swipeUp(ctx, current, `向上翻找「${stop.label}」入口`, 0.45);
    current = await settle(ctx, 450);
    if (await tryEntry()) return { found: true, snap: current };
    const fp = pageFingerprint(current);
    stagnant = fp === lastFingerprint ? stagnant + 1 : 0;
    lastFingerprint = fp;
  }
  return { found: false, snap: current };
}

/**
 * 从当前帧直接推进任务面：先沿路径走，走不动时若页面上有元宝中心入口则点它再试。
 * allowSweep 控制是否做长列表翻找；阶段②只按当前帧判断，不做重扫描。
 */
async function tryDirectTarget<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
  clicked: Array<{ x: number; y: number }>,
  allowSweep: boolean,
  home: TaskHome,
): Promise<{ done: boolean; snap: PageSnapshot }> {
  let current = snap;
  let r = await advanceRoute(ctx, current, clicked, allowSweep, home);
  if (r.done) return r;
  current = r.snap;

  // 不走元宝中心的任务面（如点淘首页 → 短剧 → 赚元宝）绝不点击「元宝中心」入口。
  if (home.rootTab === "点淘") return { done: false, snap: current };

  // 不在路径上、也不在元宝中心时，才找页面上的「元宝中心」入口回到路径起点。
  // 已经在元宝中心却未找到目标入口：那是滚动位置问题，交给 sweep 处理，
  // 绝不能点页头——真机「元宝中心规则」页头也会被包含匹配命中，点进去是规则页。
  const findCenterEntry = (snap: PageSnapshot): ScreenNode | null =>
    snap.nodes.find((n) => {
      const text = n.text.replace(/\s/g, "");
      const isCenter =
        // 首页/商城/购物车页右侧悬浮的「元宝中心」圆钮（OCR score≈1，y≈23%）。
        // iPad 模式下底部「我的」tab 被收起、要横向滑底部栏才显示，所以不靠底部 tab，
        // 直接用这个悬浮入口更可靠；它在信息流、商城、购物车页都有。
        text === "元宝中心" || text === "元宝中心O" ||
        text === "我的元宝" || text === "玩赚元宝鸭" || text === "玩嫌元宝鸭" ||
        // 首页顶部「赚元宝兑权益」卡里的「赚更多元宝」橙色按钮，也是进元宝中心的入口。
        HOME_CENTER_ENTRY_LABELS.some((label) => text === label);
      return isCenter && !isNearPoint(n.center, clicked, NAV_CLICK_TOLERANCE);
    }) ?? null;

  let centerEntry = inGoldCenter(current) ? null : findCenterEntry(current);

  // 真机 2026-12-17：归位常从短剧/视频等子频道开始，那里没有元宝中心 banner。
  // 先点顶部「推荐」切回首页信息流再找一次，避免只因停在子频道就归位失败。
  if (!centerEntry && allowSweep && isDiantaoHome(current)) {
    const recommendTab = findHomeTopTab(current, HOME_RECOMMEND_TAB);
    if (recommendTab) {
      ctx.log.decide("归位前先切回推荐信息流", `当前在点淘子频道，元宝中心入口在「${HOME_RECOMMEND_TAB}」信息流里`);
      await tapNode(ctx, recommendTab, `切到「${HOME_RECOMMEND_TAB}」信息流找元宝中心入口`);
      current = await settle(ctx, 1500);
      centerEntry = findCenterEntry(current);
    }
  }

  if (centerEntry) {
    clicked.push(centerEntry.center);
    await tapNode(ctx, centerEntry, "点击页面上的「元宝中心」入口");
    current = await settle(ctx, 2000);
    return await advanceRoute(ctx, current, clicked, allowSweep, home);
  }
  return { done: false, snap: current };
}

/**
 * 归位到指定任务面。失败返回 null，由入口决定 skipped。
 * 归位流程与具体页面无关，只用 home.route / home.isHome 驱动。
 */
export async function ensureHome<T extends BaseParams>(
  ctx: ScriptContext<T>,
  home: TaskHome,
  initialSnap?: PageSnapshot,
): Promise<PageSnapshot | null> {
  const maxRounds = Math.max(
    1,
    Math.min(6, Number((ctx.params as { maxRounds?: number }).maxRounds ?? NAV_MAX_ROUNDS) || NAV_MAX_ROUNDS),
  );
  let snap = initialSnap ?? await readFrame(ctx);

  for (let round = 1; round <= maxRounds; round += 1) {
    if (ctx.signal.aborted) return null;

    const guard = await applyGuards(ctx, snap);
    if (guard === "stop") return null;
    if (guard === "handled") snap = await readFrame(ctx);

    // ① 直接沿路径推进
    let clicked: Array<{ x: number; y: number }> = [];
    let r = await tryDirectTarget(ctx, snap, clicked, true, home);
    if (r.done) {
      ctx.log.decide(`已在${home.label}`, `第 ${round} 次查找`);
      return r.snap;
    }
    snap = r.snap;

    // ② 先返回一层再找（根页面不按返回，会退出 App）
    // 真机 2026-12-17：短剧全屏播放页顶部也有频道栏，isDiantaoHome 会误判成首页 root，
    // 于是不返回、原地反复找悬浮入口而卡死。短剧播放/内容流页要排除，允许按返回退出。
    const isRootPage =
      !isDramaFeedPage(snap) &&
      (Boolean(findBottomTab(snap, "点淘", BOTTOM_TAB_Y_RATIO)) || isDiantaoHome(snap));
    if (isTargetApp(snap.packageName) && !isRootPage) {
      const before = pageFingerprint(snap);
      await goBack(ctx, "当前页未找到入口，返回上一页再找");
      let backSnap = await settle(ctx, 1400);
      if (await tryConfirmLeaveDialog(ctx, backSnap, "归位返回上一页")) {
        backSnap = await settle(ctx, 1000);
      } else if (pageFingerprint(backSnap) === before) {
        // iOS 部分 H5 活动页禁用侧滑返回时，回退点击顶部左上角返回区
        await tryTapHeaderBackButton(ctx, backSnap, "归位返回上一页");
        backSnap = await settle(ctx, 1400);
        if (await tryConfirmLeaveDialog(ctx, backSnap, "归位返回上一页")) {
          backSnap = await settle(ctx, 1000);
        }
      }
      if (pageFingerprint(backSnap) !== before) {
        clicked = [];
        r = await tryDirectTarget(ctx, backSnap, clicked, false, home);
        if (r.done) {
          ctx.log.decide(`已在${home.label}`, `第 ${round} 次查找，返回上一页后找到`);
          return r.snap;
        }
        snap = r.snap;
      } else {
        snap = backSnap;
      }
    }

    // ③ 启动点淘 → 按宿主页 rootTab 切到底部「点淘」或「我的」tab → 沿路径推进
    const targetRootTab = home.rootTab ?? "我的";
    ctx.log.act(
      targetRootTab === "点淘" ? "打开点淘，切回点淘首页" : "打开点淘，进入元宝中心",
      `第 ${round} 次尝试`,
    );
    if (!ctx.params.dryRun) await ctx.device.app.start(APP_PACKAGE);
    snap = await settle(ctx, 2000);

    const rootTabNode = findBottomTab(snap, targetRootTab, BOTTOM_TAB_Y_RATIO);
    if (rootTabNode) {
      await tapNode(ctx, rootTabNode, `底部「${targetRootTab}」tab`);
      snap = await settle(ctx, 2000);
    } else if (isDiantaoHome(snap)) {
      // iPad 模式下底部 tab 栏被收起，「我的」要横向滑动底部栏才显示，
      // 所以这里 findBottomTab("我的") 常读不到；但只要顶部频道栏判定已在点淘首页，
      // 就不必空等底部 tab——交给 tryDirectTarget 点右侧悬浮「元宝中心」圆钮即可。
      ctx.log.debug("已在点淘首页，直接找悬浮元宝中心入口", {});
    } else {
      ctx.log.decide("首页尚未加载完成", `继续等待，查找底部的「${targetRootTab}」入口`);
      snap = await settle(ctx, 1500);
    }

    clicked = [];
    r = await tryDirectTarget(ctx, snap, clicked, true, home);
    if (r.done) {
      ctx.log.decide(`已在${home.label}`, `第 ${round} 次查找，从「${targetRootTab}」进去的`);
      return r.snap;
    }
    snap = r.snap;

    ctx.log.warn(`第 ${round}/${maxRounds} 次尝试还没到${home.label}`, summarizeFrame(snap));
  }
  return null;
}

function summarizeFrame(snap: PageSnapshot): Record<string, unknown> {
  return {
    package: snap.packageName,
    nodeCount: snap.nodes.length,
    texts: snap.nodes.slice(0, 12).map((n) => n.text),
  };
}
