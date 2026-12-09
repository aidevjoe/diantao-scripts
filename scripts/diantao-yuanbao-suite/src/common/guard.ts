import type { ScriptContext, ScreenNode } from "@pilot/script-sdk";
import { CAPTCHA_LABELS, LIVE_LEAVE_QUIT_LABELS, LIVE_LEAVE_STAY_LABELS, LIVE_LEAVE_WORDS, LIVE_LEAVE_HINT_WORDS, UPDATE_DIALOG_WORDS, LIVE_POPUP_GROUPS, SAFE_CLOSE_LABELS, PROGRESS_REWARD_WORDS, PROGRESS_REWARD_STAY_LABEL } from "../features/sign-in/words.js";
import type { BaseParams, PageSnapshot } from "./types.js";
import { coOccurs, findAny, hitCount } from "./matcher.js";
import { goBack, pollUntil, tapNode } from "./screen.js";

export type GuardResult = "ok" | "captcha" | "handled";

/**
 * 点掉弹窗按钮后必须等弹窗真的消失，再返回交给主循环。
 * 真机场景：点完「前进步数奖励」的「继续做任务」，弹窗关闭动画还没结束，
 * 下一帧又命中同一个弹窗、又点同一个坐标 (539,1655)，这一下穿透到动画后落到那里的
 * 集花卡（其「去完成」按钮就在 y≈1590，紧挨弹窗按钮 y≈1654），页面跳进集花页，
 * 但日志仍记着「看直播」——用户看到的就是日志说看直播、实际进了集花。
 */
async function dismissDialog<T extends BaseParams>(
  ctx: ScriptContext<T>,
  node: ScreenNode,
  reason: string,
  stillHere: (snap: import("./types.js").PageSnapshot) => boolean,
): Promise<void> {
  await tapNode(ctx, node, reason);
  // 等弹窗特征消失再返回；超时也停手，不把同坐标再点一遍。
  await pollUntil(ctx, (snap) => !stillHere(snap), { intervalMs: 300, maxFrames: 8 });
}

/** 验证码检测：出现即停手，不拖滑块、不猜。 */
export function hasCaptcha(snap: PageSnapshot): boolean {
  return CAPTCHA_LABELS.some((label) => snap.has(label));
}

/** 通用守卫：验证码 → 停手；更新弹窗 → 返回关掉；直播挽留 → 只点「继续做任务」。 */
export async function applyGuards<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
): Promise<GuardResult> {
  if (hasCaptcha(snap)) {
    ctx.log.decide("出现滑块验证，需要人工处理", "为避免风控，这里停手", { texts: snap.text.slice(0, 300) });
    return "captcha";
  }
  if (hitCount(snap, UPDATE_DIALOG_WORDS) >= 2) {
    await goBack(ctx, "强制更新弹窗不能点更新，返回关掉它");
    return "handled";
  }
  if (isProgressRewardDialog(snap)) {
    const stay = snap.find(PROGRESS_REWARD_STAY_LABEL);
    if (stay) {
      await dismissDialog(ctx, stay, "前进步数奖励弹窗只点「继续做任务」关掉，不点右上角 X", isProgressRewardDialog);
    } else {
      ctx.log.decide("奖励弹窗没有继续按钮", "不点关闭，等页面自己恢复");
    }
    return "handled";
  }
  if (isLiveLeaveDialog(snap)) {
    const stay = findAny(snap, LIVE_LEAVE_STAY_LABELS);
    if (stay) {
      await dismissDialog(ctx, stay, "直播间挽留弹窗只能点「继续做任务」，绝不点「残忍离开」", isLiveLeaveDialog);
    } else {
      ctx.log.decide("直播挽留弹窗没有继续按钮", "不点退出，等页面自己恢复", {
        hints: LIVE_LEAVE_HINT_WORDS.filter((w) => snap.has(w)),
      });
    }
    return "handled";
  }
  return "ok";
}

/** 前进步数奖励弹窗：标题「前进步数奖励」+「继续做任务」按钮同现。 */
export function isProgressRewardDialog(snap: PageSnapshot): boolean {
  return PROGRESS_REWARD_WORDS.some((w) => snap.has(w)) && snap.has(PROGRESS_REWARD_STAY_LABEL);
}

/** 直播挽留弹窗：命中专属文案，或「确定要离开 + 残忍离开」同现。 */
export function isLiveLeaveDialog(snap: PageSnapshot): boolean {
  if (snap.has("残忍离开") || snap.has("狠心离开")) return true;
  if (LIVE_LEAVE_HINT_WORDS.some((w) => snap.has(w))) return true;
  return snap.has("确定要离开吗") && hitCount(snap, LIVE_LEAVE_WORDS) >= 2;
}

/** 直播弹窗：同现文案组命中两项才算真弹窗（常驻挂件只命中一项）。 */
export function hasLivePopup(snap: PageSnapshot): boolean {
  return LIVE_POPUP_GROUPS.some((group) => coOccurs(snap, group, 2));
}

/** 商品详情 sheet：按钮级标记才认，避免把直播间误判成 sheet 后按 back 退出。 */
export function isProductSheet(snap: PageSnapshot): boolean {
  const hasCountdown = snap.has("秒后完成") || snap.has("秒后领奖");
  if (hasCountdown) return false;
  const buttonHit = ["加入购物车", "领券购买", "领劵购买", "立即购买", "款式选择"].some((w) =>
    snap.has(w),
  );
  if (!buttonHit) return false;
  return coOccurs(snap, ["店铺", "客服", "购物车"], 2) || snap.has("已售");
}

/** 在直播间内：常驻框架词 + 用户牌（倒计时漏读时的兜底证据）。 */
export function inLiveRoom(snap: PageSnapshot): boolean {
  const frame = ["榜第", "观看", "正在去买", "关注了主播"].some((w) => snap.has(w));
  const badge = ["新粉", "铁粉", "V会员"].some((w) => snap.has(w));
  return frame || badge;
}

/**
 * 点击弹窗关闭键：只认活动声明的明确文案白名单，且不能带退出语义。
 * 绝不认裸「×」/「✕」/通用「关闭」——商品规格「210mm×」、直播间退出键都含这些字符，
 * 一旦误命中就会每帧点同一个节点，卡死任务流程。
 */
export function findSafeClose(snap: PageSnapshot): ScreenNode | null {
  const candidates = snap.nodes.filter(
    (n) =>
      SAFE_CLOSE_LABELS.some((label) => n.text === label || n.text.includes(label)) &&
      !LIVE_LEAVE_QUIT_LABELS.some((q) => n.text.includes(q)),
  );
  return candidates[0] ?? null;
}
