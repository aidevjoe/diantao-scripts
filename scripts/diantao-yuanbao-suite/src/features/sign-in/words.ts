/** 签到页判定：强锚点、弱组合、禁止单判词 */
export const PAGE_ONLY_LABELS = ["签到赢元宝", "每日前进赚元宝"] as const;
export const PAGE_PAIR_LABELS: ReadonlyArray<readonly [string, string]> = [["随机任务", "额外得"]];
/** 这些词单独出现不算签到页（打工页也有「连续签到」） */
export const PAGE_FORBID_SINGLE = ["连续签到"] as const;

/**
 * 打工赚元宝：主页标记与「得体力」面板标记分开，避免和元宝中心同名入口卡混淆。
 * 基于真机实测整理的词表与任务分类规则。
 */
export const WORK_PAGE_ONLY_LABELS = ["打工中", "得体力", "得休力", "贏休力", "欢迎来到打工"] as const;
export const WORK_PAGE_TITLES = ["打工赚元宝", "打工賺元宝", "打工嫌元宝"] as const;
/** 元宝中心里进打工页的入口卡。 */
export const WORK_ENTRY_LABELS = ["打工赚元宝", "打工賺元宝", "打工嫌元宝"] as const;
/** 打工主页上展开「做任务赚体力」面板的入口；OCR 把「体力」误读成「休力」。 */
export const WORK_PANEL_ENTRY_LABELS = ["得体力", "得休力", "贏休力"] as const;
/** 打工任务面板独特标记（主页也有「得体力」按钮，不能拿它判面板）。 */
export const WORK_PANEL_LABELS = ["做任务赚体力", "做任务 赚体力", "做任务赚体力奖励"] as const;
/** 右上角元宝商城体力卡：按位置识别，标题是轮换商品名，词表只用于回退。 */
export const WORK_MALL_CARD_HINT = "元宝商城" as const;
/** 商城里贴在商品流上的「滑动浏览N秒」浮标；只滑不点，点了跳详情做废任务。 */
export const WORK_MALL_BROWSE_LABELS = ["滑动浏览", "动浏览", "浏览"] as const;

/** 睡觉赚元宝页判定：标题 + 页面专属标记，避免和元宝中心入口卡的「睡觉赚元宝」混淆。 */
/** 睡觉页专属标记；「新气泡」后接的刷新时间会变，只认前缀。 */
export const SLEEP_PAGE_LABELS = ["后可开启晚睡", "定提醒", "新气泡", "午睡起床"] as const;
/**
 * 领元宝兑权益：元宝中心入口标题的三种形态 + 端侧把「兑」读成「兌」的写法。
 * 真机页头可能带噪声前缀（「く领元宝兌权益 1389805 可兑138.98元」），判页只取包含关系。
 */
export const RIGHTS_ENTRY_LABELS = [
  "领元宝 兑权益",
  "领元宝兑权益",
  "元宝狂欢节",
  // Android 真机实测：入口卡「权益」被读成「校益 / 权校益」，逐条列举，不做泛化改字。
  "领元宝兑校益",
  "领元宝兑权校益",
  "领元宝 兑校益",
  "领元宝 兑权校益",
  "领元宝兌校益",
  "领元宝兌权校益",
] as const;
export const RIGHTS_PAGE_TITLES = [
  "领元宝 兑权益",
  "领元宝兑权益",
  "领元宝兌权益",
  "元宝狂欢节",
  "领元宝权益",
  "领元宝兑校益",
  "领元宝兑权校益",
  "领元宝兌校益",
  "领元宝兌权校益",
] as const;
/** 顶部三个 tab；任务列表在「快速领」，进入时有时停在「签到领」。 */
export const RIGHTS_TABS = ["签到领", "快速领", "下单返"] as const;
export const RIGHTS_QUICK_TAB = "快速领";

/** 看短剧赚元宝：点淘首页 → 顶部「短剧」tab → 右侧「赚元宝」浮标展开的底部面板。 */
export const DRAMA_PANEL_LABELS = ["看短剧赚元宝", "看短剧 赚元宝", "元宝可解锁短剧"] as const;
export const DRAMA_PANEL_PAIR_LABELS: ReadonlyArray<readonly [string, string]> = [
  ["做任务得元宝", "连续签到7天"],
  ["做任务得元宝", "兑红包"],
];
export const DRAMA_TOP_TABS = ["关注", "直播", "短剧", "推荐"] as const;
export const DRAMA_FEED_LABELS = ["追剧", "看全集", "选集", "更多精彩短剧", "倍速"] as const;
export const DRAMA_EARN_FLOAT_LABELS = ["赚元宝", "賺元宝", "嫌元宝"] as const;

/** 走路赚元宝：元宝中心入口 + 主页专属标记 + 「赚步数」任务面板标记。 */
export const WALK_ENTRY_LABELS = ["走路赚元宝", "走路賺元宝", "走路嫌元宝"] as const;
export const WALK_PAGE_TITLES = ["走路赚元宝", "走路賺元宝", "走路嫌元宝"] as const;
export const WALK_PAGE_ONLY_LABELS = ["今日已走", "现在可走", "赚步数"] as const;
export const WALK_PANEL_ENTRY_LABELS = ["赚步数", "賺步数", "嫌步数"] as const;
export const WALK_PANEL_LABELS = ["做任务赚步数", "做任务 赚步数"] as const;

/** 摇一摇赚元宝：元宝中心入口 + 主页专属标记 + 「赚次数」任务面板标记。 */
export const SHAKE_ENTRY_LABELS = ["摇一摇赚元宝", "摇一摇賺元宝", "摇一摇嫌元宝"] as const;
export const SHAKE_PAGE_TITLES = [
  "摇一摇PK赚元宝",
  "摇一摇PK賺元宝",
  "摇一摇PK嫌元宝",
  "PK赚元宝",
  "PK賺元宝",
  "PK嫌元宝",
] as const;
export const SHAKE_PAGE_ONLY_LABELS = [
  "摇一摇PK赚元宝",
  "PK赚元宝",
  "PK5次可得额外",
  "摇一摇开始PK",
  "赚次数",
] as const;
export const SHAKE_PANEL_ENTRY_LABELS = ["赚次数", "賺次数", "嫌次数"] as const;
export const SHAKE_PANEL_LABELS = ["做任务赚次数", "做任务 赚次数"] as const;

/**
 * 任务面专属标记（签到页/睡觉页/打工主页/得体力面板/领元宝兑权益/看短剧赚元宝/走路赚元宝/摇一摇赚元宝）。
 * 供「判元宝中心」做排他：这些页面都可能含「元宝商城限时秒杀」或「走路赚元宝」等中心同名卡，
 * 单靠命中 CENTER_PAGE_LABELS 会把已站在任务面的帧误判成元宝中心，
 * 进而在面板里翻找入口、空翻十几下再返回重启。
 * 与上面各页面自己的 isXxxPage 判据共用同一批词，保持一致。
 */
export const TASK_SURFACE_MARKERS = [
  ...PAGE_ONLY_LABELS,
  ...WORK_PAGE_ONLY_LABELS,
  ...WORK_PANEL_LABELS,
  ...SLEEP_PAGE_LABELS,
  // 用 tab 词而不是入口标题：元宝中心也有「领元宝兑权益」入口卡，不能用它做排他。
  ...RIGHTS_TABS,
  ...DRAMA_PANEL_LABELS,
  ...WALK_PAGE_ONLY_LABELS,
  ...WALK_PANEL_LABELS,
  ...SHAKE_PAGE_ONLY_LABELS,
  ...SHAKE_PANEL_LABELS,
] as const;
/** 睡觉页标题的 OCR 等价写法（同入口误识），用于 isSleepPage 判页。 */
export const SLEEP_PAGE_TITLES = [
  "睡觉赚元宝",
  "睡党賺元宝",
  "睡党嫌元宝",
  "睡党赚元宝",
] as const;
/**
 * 元宝中心「玩赚元宝鸭」里的睡觉卡入口。
 * 端侧 OCR 形近误识真机出现过「睡党賺元宝 / 睡党嫌元宝」（睡→睡党、赚→賺/嫌），
 * 逐条列等价写法，和「今日签到/今日笠到」同理，不做泛化替换。
 */
export const SLEEP_ENTRY_LABELS = [
  "睡觉赚元宝",
  "睡党賺元宝",
  "睡党嫌元宝",
  "睡觉賺元宝",
  "睡觉嫌元宝",
  "睡党赚元宝",
] as const;
/** 睡觉页气泡上方奖励数字的相邻词；用来区分真任务气泡和商品文案。 */
export const SLEEP_BUBBLE_REWARD_LABEL = "元宝";
/** 睡觉页气泡标题允许拆成多行（如「浏览并收集」+「3朵花」），拼行后按 y 从上到下取。 */
export const SLEEP_BUBBLE_TITLE_MAX_CHARS = 16;

/**
 * 首页顶部「赚元宝兑权益」卡里的「赚更多元宝」橙色按钮文案（真机 2026-12-17）。
 * 归位进元宝中心的入口有两个，优先用右侧悬浮「元宝中心」圆钮（见 navigation.ts，
 * 首页/商城/购物车页都有）；本词表是顶部按钮兜底。
 * iPad 模式下底部 tab 栏被收起、「我的」要横向滑底部栏才显示，故不靠底部 tab 归位。
 * 仅用于归位找入口，不进 CENTER_PAGE_LABELS（那是判"已站在元宝中心"用的，
 * 「赚更多元宝」在任务页也会出现，混进去会误判）。
 */
export const HOME_CENTER_ENTRY_LABELS = [
  "赚更多元宝",
  "赚更多元寳",
  "赚更多元寶",
] as const;
/** 首页顶部频道 tab：归位时若停在短剧/视频等非推荐频道，先切回「推荐」信息流才有元宝中心入口。 */
export const HOME_RECOMMEND_TAB = "推荐";

/** 元宝中心入口 */
export const CENTER_PAGE_LABELS = [
  "我的元宝",
  "元宝商城",
  "玩赚元宝鸭",
  "玩嫌元宝鸭",
  "走路赚元宝",
  // 页头「元宝中心」误识成「く无宝中心 O」。只认这个误识形态：标准「元宝中心」
  // 同时也是「我的」页的入口卡文案，用它判页会在「我的」页误命中、未找到任务入口。
  "无宝中心",
  // 滚动后页头滑出屏幕时，靠元宝中心专属入口卡判页。这些卡是中心页独有、
  // 不会出现在签到/睡觉/打工任务页；「睡觉赚元宝」因和睡觉页标题重名特意不收。
  "每日开店赚元宝",
  "猜你喜欢赚元宝",
  "看直播,赚元宝",
  "看视频,赚元宝",
  "鸭鸭快跑",
  "消消赚红包",
  "打工赚元宝",
  "打工嫌元宝",
  "摇一摇赚元宝",
  "睡觉赚元宝",
  "睡党賺元宝",
  "睡党嫌元宝",
  "查看规则",
] as const;
/** 端侧 OCR 偶发把「签」读成「笠」，入口标题按两种写法都认，形近纠偏留在脚本业务层。 */
export const SIGN_IN_ENTRY_LABELS = ["今日签到", "今日笠到"] as const;
export const SIGN_IN_ENTRY_BUTTON_LABELS = ["去看看", "去完成", "去参与"] as const;
export const BOTTOM_TAB_Y_RATIO = 0.88;

/** 卡片按钮 / 标题噪声 */
export const TASK_ACTION_LABELS = ["去完成", "去领取", "领奖励", "领取", "去浏览", "去逛逛"] as const;
export const CARD_NOISE_RE =
  /额外得|元宝|去完成|去参与|去看看|随机任务|已前进|每日前进|可前进|完成1次任务|签到赢元宝/;
export {
  CJK_RE,
  DEFAULT_UNKNOWN,
  FLOWERS_RE,
  MINUTES_RE,
  PROGRESS_RE,
  SECONDS_RE,
  TASK_RULES,
  classifyTask,
  sameTask,
  stableTitle,
  titleProgress,
} from "../../common/classifier.js";
export const CARDS_COLUMN_TOLERANCE = 180;
export const CARD_TITLE_MAX_CHARS = 16;
export const CARD_TITLE_MAX_GAP = 320;
export const CARD_SAME_TITLE_MAX_DIST = 320;
/** 标题节点宽度上限：排除整行拼接的 OCR 噪声（Mock 节点固定 600px，故留到 900）。 */
export const CARD_MAX_WIDTH = 900;

/** 视频执行器 */
export const VIDEO_PAUSE_WORDS = ["计时已暂停", "上滑继续"];
export const VIDEO_DONE_WORDS = ["已发放", "奖励已到账", "计时结束"];

/** 直播执行器 */
export const LIVE_SWIPE_HINT_WORDS = ["上滑", "任务", "时长"];
export const LIVE_REDUCE_TOAST_WORDS = ["成功上滑", "减10s已生效"];
export const LIVE_POPUP_GROUPS: readonly (readonly string[])[] = [
  ["恭喜抢到", "领取并使用"],
  ["惊喜红包", "限本直播间使用", "无门槛", "领取后自动关注", "含2个红包"],
];
export const LIVE_LEAVE_WORDS = ["确定要离开吗", "残忍离开", "继续做任务"];
export const LIVE_LEAVE_HINT_WORDS = ["未完成看直播", "任务还未完成", "离开直播间"];
export const LIVE_LEAVE_STAY_LABELS = ["继续做任务", "继续观看", "取消"];
export const LIVE_LEAVE_QUIT_LABELS = ["残忍离开", "狠心离开", "离开"];
/** 主动退出页面时弹出的离开确认按钮：强文案直接确认离开，弱文案需配合离开确认语境，避免误点无关「确认」。 */
export const LEAVE_CONFIRM_STRONG_LABELS = ["残忍离开", "狠心离开", "确认离开"] as const;
export const LEAVE_CONFIRM_CONTEXT_WORDS = [
  "确定要离开吗",
  "确定离开",
  "确认离开",
  "未完成看直播",
  "任务还未完成",
  "离开直播间",
] as const;
export const LEAVE_CONFIRM_WEAK_LABELS = ["离开", "确认", "Leave"] as const;
/** 页面顶部左上角返回按钮文案（仅在导航栏区域匹配，避免误点正文里的「返回顶部」）。 */
export const TOP_BACK_BUTTON_LABELS = ["返回", "Back"] as const;
export const LIVE_ROOM_WORDS = ["榜第", "观看", "正在去买", "关注了主播", "直播抽奖", "直播下单"];
export const LIVE_ROOM_BADGE_WORDS = ["新粉", "铁粉", "V会员"];
export const SHEET_BUTTON_WORDS = ["加入购物车", "领券购买", "领劵购买", "立即购买", "款式选择", "已选"];
export const SHEET_BOTTOM_BAR_WORDS = ["店铺", "客服", "购物车"];
export const UPDATE_DIALOG_WORDS = ["快来更新点淘", "立即更新", "更新包大小"];

/** 浏览执行器 */
export const BROWSE_LIMIT_WORDS = [
  "已完成今日滑动浏览任务",
  "今日滑动浏览任务已完成",
  "今日已完成滑动浏览任务",
  "滑动浏览今日已完成",
];
export const BROWSE_SUCCESS_WORDS = ["任务成功"];
export const BROWSE_DONE_WORDS = ["浏览完成", "已完成浏览", "任务已完成", "任务完成"];

/** 查看优惠宝贝（browse-detail）：点进商品详情→返回算一次 */
export const DETAIL_PAGE_WORDS = ["商品详情", "宝贝详情", "加入购物车", "领券购买", "领劵购买", "款式选择"] as const;
export const DETAIL_NAV_WORDS = ["返回", "搜索", "领元宝", "领步数", "购物车", "我的", "首页"] as const;
export const DETAIL_DONE_WORDS = ["已完成", "已发奖", "任务完成", "奖励已发放"] as const;

/** 集花执行器 */
export const FLOWER_PAGE_WORDS = ["集花领", "集花收集指引", "点击花朵并收集", "浏览收集页面"];
export const FLOWER_DONE_WORDS = ["已发奖", "奖励已发放", "奖励已到账", "领取成功"];
/**
 * 集花发奖判定：整词命中优先；端侧 OCR 真机（魅族，frame 20，score 0.89）会把
 * 「已发奖」读成单独的「发奖」（「已」被商品标题吞掉），导致 rewardSeen 漏读、
 * 收完花后误判偏离集花页反复 goBack。这里仅放宽到独立短节点即可，长商品文案不算。
 */
export function hasFlowerReward(snap: {
  has(label: string): boolean;
  nodes: Array<{ text?: string }>;
}): boolean {
  if (FLOWER_DONE_WORDS.some((w) => snap.has(w))) return true;
  return snap.nodes.some((n) => {
    const t = (n.text || "").replace(/\s/g, "");
    return t.length <= 4 && /发奖/.test(t);
  });
}
export const FLOWER_PICK_LABEL = "点我收集";

/**
 * 「搜索宝贝后收集N朵花」：落地页标记（点进任务卡第一屏）。
 * 端侧 OCR 实测把标题读成「搜素宝贝后收集2朵花」（索→素）、副标题读成「搜索领元皇」（宝→皇），
 * 逐条列等价写法；漏判会让整段搜索落地流程被跳过，直接落到集花页判定而反复重试。
 */
export const SEARCH_FLOWER_LANDING_WORDS = [
  "搜索宝贝后收集",
  "搜素宝贝后收集",
  "搜索领元宝",
  "搜索领元皇",
  // 走路赚元宝「搜索宝贝后浏览45秒」的落地页标题是「搜索领步数」（不是集花页的「搜索领元宝」）。
  // 端侧 OCR 形近变体逐条列，不做泛化改字。漏判会让点大搜索框这步被跳过、输入写到没聚焦的页面。
  "搜索领步数",
  "搜素领步数",
  "搜索领步数奖励",
] as const;
/** 点落地页大搜索框后进入「集花领68元宝奖励」页，顶部输入框自动聚焦、键盘弹出；提交键是「搜索」（部分版本为「领元宝」）。 */
export const SEARCH_FLOWER_KEYBOARD_WORDS = ["集花领", "集花奖励"] as const;
export const SEARCH_FLOWER_SUBMIT_LABELS = ["搜索", "领元宝"] as const;
export const SEARCH_FLOWER_INPUT_LABEL = "输入想买的商品";
export const SEARCH_FLOWER_EMPTY_TOAST = "搜索内容不能为空";
/**
 * 中性搜索词：只为触发结果页让集花浮层出现，不依赖搜索结果内容。
 * 必须是有意义的中文词——纯数字会被点淘判为「请输入有意义的搜索词」而拒绝；
 * 平台 inputText 走 accessibility.snapshot 直写 textField、不经输入法，中文可正常写入。
 */
export const SEARCH_FLOWER_KEYWORD = "纸巾";

/**
 * 商品流顶部搜索框里的「搜索宝贝后浏览45秒」任务。
 * 端侧 OCR 把「搜索」读成「搜素」，两种写法都要认；提交按钮是「领元宝」。
 */
export const SEARCH_BROWSE_BAR_LABELS = [
  "搜索宝贝后浏览",
  "搜素宝贝后浏览",
  "接素宝贝后浏览", // 真机探针 9132 实测：「搜索」被端侧 OCR 读成「接素」
] as const;

/**
 * 商品流顶部搜索框里的集花任务（真机 2026-12-17 魅族：平台把原「搜索宝贝后浏览45秒」
 * 换成了「搜索并收集2朵花+100元宝」）。点这个框进的落地页仍是「搜索宝贝后收集N朵花」，
 * 因此执行流程完全复用 runSearchFlower，只是顶部框文案不同。
 * 端侧 OCR 形近变体逐条列：索→素、并→井。
 */
export const SEARCH_COLLECT_BAR_LABELS = [
  "搜索并收集",
  "搜素并收集",
  "接素并收集",
  "搜索井收集",
  "搜素井收集",
] as const;
// 走路页提交按钮是「领步数」（DETAIL_NAV_WORDS 已收录），集花/睡觉页是「领元宝」或「搜索」。
export const SEARCH_BROWSE_SUBMIT_LABELS = ["领元宝", "领步数", "搜索"] as const;
export const SEARCH_BROWSE_MAX_ROUNDS = 12;

/** 前进步数奖励弹窗：任务完成后弹出「前进步数奖励/恭喜获得N元宝」，只能点「继续做任务」关掉。 */
export const PROGRESS_REWARD_WORDS = ["前进步数奖励"] as const;
export const PROGRESS_REWARD_STAY_LABEL = "继续做任务";

/**
 * 「限时看视频福利」弹窗：做任务途中盖在活动页上的诱导弹窗（最高888元宝 / 看30秒视频立得 / 立即领奖）。
 * 右上角 X 是图形按钮，OCR 未读取到文字——只能靠 findImage 模板匹配定位并点击关闭。
 * 特征是强文案 + 宿主页标题同现：只有确认弹窗确实盖在页面上才处理，避免误伤正常任务卡。
 * 一旦漏关，点击会全被弹窗拦截，而宿主页标题仍在会让 home.isHome 误判"已回到任务页完成任务"，陷入重复循环。
 */
export const BONUS_VIDEO_DIALOG_WORDS = ["限时看视频福利", "看30秒视频立得", "最高888元宝", "立即领奖"] as const;
/**
 * 弹窗右上角图形关闭 X 的专用模板：白色圆圈 + 白色 X，背景已抠成透明（RGBA，alpha 0/255）。
 * 透明 PNG 会被 SDK 自动识别并用 mask 模式——只匹配非透明的 X 形状，背景色不参与，
 * 即使弹窗底层页面/背景变化也能命中。不能复用 popup-close.png（浅灰细 X，视觉不同会 0 hit）。
 */
export const DIALOG_CLOSE_TEMPLATE = "assets/bonus-close.png";
/** 关闭 X 的搜索区域：右上角（避开页面中部的卡片 X / 商品角标）。真机 X 圆心约 (0.795, 0.20)。 */
export const BONUS_DIALOG_CLOSE_REGION: readonly [number, number, number, number] = [0.70, 0.08, 0.95, 0.34];
/** findImage 未命中时的回退点击比例（真机 X 圆心 ≈ 0.795, 0.20）。已先确认弹窗文案在场，故此处点击安全。 */
export const BONUS_DIALOG_CLOSE_RATIO: readonly [number, number] = [0.795, 0.20];

/**
 * 签到成功弹窗：签到后盖在签到页上的奖励弹窗（签到成功 / 恭喜获得N元宝 / 可提现 / 做任务赚更多元宝）。
 * 真机证据（魅族 20，1080×2348）：弹窗盖住页面时页头「签到赢元宝」仍在，
 * home.isHome 会误判已回到签到页；弹窗又吞掉所有点击与滑动，导致浏览任务卡在 0/6 死循环。
 * 必须在每帧守卫里优先关掉它。
 */
export const SIGNIN_SUCCESS_DIALOG_WORDS = [
  "签到成功",
  "恭喜获得",
  "可提现",
  "做任务赚更多元宝",
] as const;
/** 关闭动作：真机 OCR score 0.9997，点一次即关窗回到签到页。 */
export const SIGNIN_DIALOG_ACTION_LABELS = [
  "做任务赚更多元宝",
  "做任务赚更多",
  "赚更多元宝",
] as const;

/** 通用完成提示 / 领奖弹窗 */
export const REWARD_DONE_WORDS = ["恭喜完成任务", "奖励已发放", "奖励已到账"];
export const CLAIM_WORDS = ["开心收下", "确认领取", "立即领取", "继续做任务"];
/** 弹窗安全关闭键：只认明确文案，绝不认裸「×」/通用「关闭」——商品规格「210mm×」和直播间退出键都会误命中。 */
export const SAFE_CLOSE_LABELS = ["开心收下", "收下奖励", "我知道了"] as const;

/** 风控验证码：出现即停止 */
export const CAPTCHA_LABELS = ["请拖动下方滑块完成验证", "向右滑动验证", "通过验证以确保正常访问"];

/** 访问频率限制：需与提示重试文案共现，避免把普通“稍后重试”误判成风控页。 */
export const RISK_LIMIT_LABELS = ["访问太频繁", "操作太频繁", "请求太频繁"] as const;
export const RISK_RETRY_LABELS = ["请稍后重试", "稍后再试"] as const;
