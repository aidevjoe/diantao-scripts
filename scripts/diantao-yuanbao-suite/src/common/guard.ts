import type { ImageMatchResult, ScriptContext, ScreenNode } from "@pilot/script-sdk";
import {
  CAPTCHA_LABELS,
  RISK_LIMIT_LABELS,
  RISK_RETRY_LABELS,
  LIVE_LEAVE_QUIT_LABELS,
  LIVE_LEAVE_STAY_LABELS,
  LIVE_LEAVE_WORDS,
  LIVE_LEAVE_HINT_WORDS,
  UPDATE_DIALOG_WORDS,
  LIVE_POPUP_GROUPS,
  SAFE_CLOSE_LABELS,
  PROGRESS_REWARD_WORDS,
  PROGRESS_REWARD_STAY_LABEL,
  BONUS_VIDEO_DIALOG_WORDS,
  DIALOG_CLOSE_TEMPLATE,
  BONUS_DIALOG_CLOSE_REGION,
  BONUS_DIALOG_CLOSE_RATIO,
  SIGNIN_SUCCESS_DIALOG_WORDS,
  SIGNIN_DIALOG_ACTION_LABELS,
} from "../features/sign-in/words.js";
import type { BaseParams, PageSnapshot } from "./types.js";
import { coOccurs, findAny, hitCount } from "./matcher.js";
import { goBack, pollUntil, tapNode, tapPoint, tapRatio } from "./screen.js";

export type GuardResult = "ok" | "stop" | "handled";

/**
 * 点掉弹窗按钮后必须等弹窗真的消失，再返回交给主循环。
 * 真机场景：点完「前进步数奖励」的「继续做任务」，弹窗关闭动画还没结束，
 * 下一帧又命中同一个弹窗、又点同一个坐标 (539,1655)，这一下穿透到动画后落到那里的
 * 集花卡（其「去完成」按钮就在 y≈1590，紧挨弹窗按钮 y≈1654），页面跳进集花页，
 * 但日志仍记着「看直播」——避免日志显示看直播、实际进入集花页的误导。
 */
async function dismissDialog<T extends BaseParams>(
  ctx: ScriptContext<T>,
  node: ScreenNode,
  reason: string,
  stillHere: (snap: import("./types.js").PageSnapshot) => boolean,
): Promise<void> {
  await tapNode(ctx, node, reason);
  // 等弹窗特征消失再返回；超时也停止，不把同坐标再点一遍。
  await pollUntil(ctx, (snap) => !stillHere(snap), { intervalMs: 300, maxFrames: 8 });
}

/** 验证码检测：出现即停止，不拖滑块、不猜。 */
export function hasCaptcha(snap: PageSnapshot): boolean {
  return CAPTCHA_LABELS.some((label) => snap.has(label));
}

/**
 * 访问频率限制检测：限流文案 + 重试提示必须在同一节点共现。
 * snap.has 是整帧任意节点匹配，跨节点共现可能把背景页和临时 toast 拼成误判；
 * 同一节点判定更严格，又能容忍 OCR 把整句切成多种空格/标点。
 */
export function hasRiskLimit(snap: PageSnapshot): boolean {
  return snap.nodes.some((node) => {
    const text = node.text.replace(/\s/g, "");
    const limited = RISK_LIMIT_LABELS.some((label) => text.includes(label.replace(/\s/g, "")));
    const retry = RISK_RETRY_LABELS.some((label) => text.includes(label.replace(/\s/g, "")));
    return limited && retry;
  });
}

/** 通用守卫：风控 → 停止；更新弹窗 → 返回关掉；直播挽留 → 只点「继续做任务」。 */
export async function applyGuards<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
): Promise<GuardResult> {
  if (hasCaptcha(snap)) {
    ctx.log.decide("出现滑块验证，需要人工处理", "为避免风控，这里停止", { texts: snap.text.slice(0, 300) });
    return "stop";
  }
  if (hasRiskLimit(snap)) {
    ctx.log.decide("出现访问频率限制，需要人工处理", "命中风控限制，立即停止", { texts: snap.text.slice(0, 300) });
    return "stop";
  }
  if (hitCount(snap, UPDATE_DIALOG_WORDS) >= 2) {
    await goBack(ctx, "强制更新弹窗不能点更新，返回关掉它");
    return "handled";
  }
  if (isSignInSuccessDialog(snap)) {
    const closed = await closeSignInSuccessDialog(ctx, snap);
    if (closed) {
      await pollUntil(ctx, (s) => !isSignInSuccessDialog(s), { intervalMs: 300, maxFrames: 8 });
    }
    return "handled";
  }
  if (isBonusVideoDialog(snap)) {
    const closed = await closeBonusVideoDialog(ctx, snap);
    if (closed) {
      await pollUntil(ctx, (s) => !isBonusVideoDialog(s), { intervalMs: 300, maxFrames: 8 });
    }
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

/**
 * 签到成功弹窗：必须「签到成功」+ 至少一条奖励/动作文案共现才算（阈值 2）。
 * 单独「签到成功」也可能是任务卡完成提示或 toast，不能据此点关闭键；
 * 真机证据：弹窗含「签到成功 / 恭喜获得888元宝 / 可提现 / 做任务赚更多元宝」，
 * 且盖住页面时页头「签到赢元宝」仍在，必须在守卫里优先关掉，否则浏览任务卡在 0/6 死循环。
 */
export function isSignInSuccessDialog(snap: PageSnapshot): boolean {
  if (!snap.has("签到成功")) return false;
  return coOccurs(snap, SIGNIN_SUCCESS_DIALOG_WORDS, 2);
}

/**
 * 关闭「签到成功」弹窗：主用真机验证过的文案按钮「做任务赚更多元宝」（OCR score 0.9997，
 * 点一次即干净关窗回到签到页）。文案节点漏读时退回 findImage 命中右上角白圈 X
 * （真机 bonus-close.png score 0.857 / popup-close.png 0.994），两者都不依赖整段文案齐全。
 */
async function closeSignInSuccessDialog<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
): Promise<boolean> {
  const action = findAny(snap, SIGNIN_DIALOG_ACTION_LABELS);
  if (action) {
    await tapNode(ctx, action, "点「做任务赚更多元宝」关掉签到成功弹窗");
    ctx.log.decide("关掉签到成功弹窗", "点文案按钮，真机验证一次即关闭");
    return !ctx.params.dryRun;
  }
  // 兜底：文案 OCR 漏读时用图像匹配点右上角 X。
  if (typeof ctx.screen.findImage === "function") {
    try {
      const hit: ImageMatchResult | null = await ctx.screen.findImage(DIALOG_CLOSE_TEMPLATE, {
        mode: "mask",
        threshold: 0.72,
        region: BONUS_DIALOG_CLOSE_REGION as [number, number, number, number],
        templateBaseWidth: 1080,
        scales: [0.85, 1.0, 1.15],
      });
      if (hit) {
        await tapPoint(ctx, hit.center.x, hit.center.y, "关掉签到成功弹窗 X（findImage 兜底）", {
          score: hit.score,
          mode: hit.mode,
          scale: hit.scale,
          bounds: hit.bounds,
        });
        ctx.log.decide("findImage 命中签到弹窗关闭 X", `score=${hit.score.toFixed(2)}`);
        return !ctx.params.dryRun;
      }
    } catch (err) {
      ctx.log.warn("findImage 匹配签到弹窗关闭 X 失败", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  ctx.log.decide("签到成功弹窗没有可用关闭键", "不盲点，等页面自己恢复", {
    texts: snap.text.slice(0, 200),
  });
  return false;
}

/**
 * 「限时看视频福利」诱导弹窗：标题 + 副文案同现才算（阈值 2，避免单条文案误伤任务卡）。
 * 弹窗盖住活动页时标题「睡觉赚元宝」仍在，home.isHome 会误判已回到任务页，
 * 因此必须在主循环守卫里优先拦截并关掉它。
 */
export function isBonusVideoDialog(snap: PageSnapshot): boolean {
  if (!snap.has("限时看视频福利")) return false;
  return coOccurs(snap, BONUS_VIDEO_DIALOG_WORDS, 2);
}

/**
 * 关闭「限时看视频福利」弹窗右上角图形 X（OCR 未读取到该 X 的文字）。
 * 主用 findImage 模板匹配（白色圆圈 X，专属 assets/bonus-close.png）；
 * 未命中时按真机固定比例 (0.795, 0.20) 回退点击——调用前已确认弹窗文案在场，
 * 且该点位是弹窗右上角关闭区，不是「立即领奖」按钮，故回退点击是安全的，
 * 不再像旧版那样每帧重复循环 0 hit 却什么都不做。
 */
async function closeBonusVideoDialog<T extends BaseParams>(
  ctx: ScriptContext<T>,
  snap: PageSnapshot,
): Promise<boolean> {
  if (typeof ctx.screen.findImage === "function") {
    try {
      const hit: ImageMatchResult | null = await ctx.screen.findImage(DIALOG_CLOSE_TEMPLATE, {
        // 透明 PNG：mask 模式只用非透明的白色 X 形状匹配，背景不参与，换背景也能命中。
        mode: "mask",
        threshold: 0.72,
        region: BONUS_DIALOG_CLOSE_REGION as [number, number, number, number],
        templateBaseWidth: 1600,
        scales: [0.85, 1.0, 1.15],
      });
      if (hit) {
        await tapPoint(ctx, hit.center.x, hit.center.y, "关闭「限时看视频福利」弹窗 X（findImage）", {
          score: hit.score,
          mode: hit.mode,
          scale: hit.scale,
          bounds: hit.bounds,
        });
        ctx.log.decide("findImage 命中福利弹窗关闭 X", `score=${hit.score.toFixed(2)}`);
        return !ctx.params.dryRun;
      }
    } catch (err) {
      ctx.log.warn("findImage 匹配福利弹窗关闭 X 失败，改用固定比例回退", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  // 回退：真机 X 圆心固定在右上 (0.795, 0.20)，弹窗文案已确认在场，点此安全。
  const [rx, ry] = BONUS_DIALOG_CLOSE_RATIO;
  await tapRatio(ctx, rx, ry, snap, "关闭「限时看视频福利」弹窗 X（固定比例回退）");
  ctx.log.decide("findImage 未命中，按固定比例点福利弹窗关闭 X", `ratio=(${rx}, ${ry})`);
  return !ctx.params.dryRun;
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

/** 在直播间内：常驻框架词 + 身份标识（倒计时漏读时的回退证据）。 */
export function inLiveRoom(snap: PageSnapshot): boolean {
  const frame = ["榜第", "观看", "正在去买", "关注了主播"].some((w) => snap.has(w));
  const badge = ["新粉", "铁粉", "V会员"].some((w) => snap.has(w));
  return frame || badge;
}

/**
 * 点击弹窗关闭键：只认活动声明的明确文案白名单，且不能带退出语义。
 * 绝不认裸「×」/「✕」/通用「关闭」——商品规格「210mm×」、直播间退出键都含这些字符，
 * 一旦误命中就会每帧点同一个节点，阻塞任务流程。
 */
export function findSafeClose(snap: PageSnapshot): ScreenNode | null {
  const candidates = snap.nodes.filter(
    (n) =>
      SAFE_CLOSE_LABELS.some((label) => n.text === label || n.text.includes(label)) &&
      !LIVE_LEAVE_QUIT_LABELS.some((q) => n.text.includes(q)),
  );
  return candidates[0] ?? null;
}
