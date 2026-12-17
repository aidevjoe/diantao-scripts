import type { ScreenNode, ScreenSnapshot, ScriptContext } from "@pilot/script-sdk";

/** 任务类型；未在本期实现的类型仍保留在联合类型里，供注册表统一 skipped。 */
export type TaskKind =
  | "video"
  | "live"
  | "browse"
  | "flower"
  | "browse-detail"
  | "search-flower"
  | "search-browse"
  | "mall-energy"
  | "guess_price"
  | "manual";

/** 公共参数形状；各入口可在此基础上扩展。 */
export interface BaseParams extends Record<string, unknown> {
  dryRun?: boolean;
}

/** 带拼接全文与便捷查找的页面快照。 */
export interface PageSnapshot extends ScreenSnapshot {
  /** 所有节点文本以空格拼接，供 joined_text 式判定。 */
  text: string;
  find(label: string | RegExp): ScreenNode | null;
  findAll(label: string | RegExp): ScreenNode[];
  has(label: string): boolean;
}

/**
 * 导航路径中的一站：站在 `isHere` 判定的页面上，点 `entryLabels` 命中的入口，
 * 就前进到路径的下一站（最后一站直达任务面）。
 *
 * 单入口页面（签到/睡觉）只有一站；打工页要先从元宝中心进打工页、再点「得体力」
 * 展开任务面板，是两站。导航引擎逐站推进，不认具体页面文案。
 */
export interface NavStop {
  /** 这一站的名字，只用于日志。 */
  label: string;
  /** 当前帧是否停在这一站所在的页面。 */
  isHere(snap: PageSnapshot): boolean;
  /** 这一站上通向下一站的入口文案。 */
  entryLabels: readonly string[];
  /** 自定义入口定位（如顶部合并 tab 栏按字位切分、右侧固定浮标）；缺省走 findTitleEntry。 */
  findEntry?(snap: PageSnapshot): ScreenNode | null;
  /** 入口藏在长列表里、需要上下滑动才能看到时置 true。 */
  sweep?: boolean;
}

/**
 * 任务面适配器：任务列表实际所在的页面（可能是独立页，也可能是覆盖在别页上的弹窗面板）。
 * 签到页、睡觉页、打工任务面板、看短剧赚元宝面板各提供一份定义，由同一个主循环识别任务、
 * 分派执行器；执行器只依赖这里的能力，不认具体页面文案。
 */
export interface TaskHome {
  /** 稳定标识，用于日志与入口区分。 */
  id: string;
  /** 任务日志中展示的页面名。 */
  label: string;
  /**
   * 归位重启点淘后先切到哪个底部 tab：默认「我的」（进元宝中心）；
   * 看短剧赚元宝走「点淘」首页 → 短剧 → 赚元宝，不经元宝中心。
   */
  rootTab?: "我的" | "点淘";
  /** 当前帧是否就是任务面（任务列表所在页面）。 */
  isHome(snap: PageSnapshot): boolean;
  /**
   * 从元宝中心到任务面的有序路径。第一站必定是元宝中心，最后一站的入口直达任务面。
   * 单入口页面一站即可；多步页面（如打工页要先点「得体力」）逐站追加。
   */
  route: readonly NavStop[];
  /** 解析本页任务列表。 */
  parseTasks(snap: PageSnapshot): TaskSpec[];
  /**
   * 归位后、解析前的一次性页面准备：切到正确 tab / 展开或收起面板等。
   * 返回准备后的新帧；默认不需要。这样主循环不认识具体页面控件。
   */
  prepare?: <T extends BaseParams>(ctx: ScriptContext<T>, snap: PageSnapshot) => Promise<PageSnapshot>;
  /** 是否需要在归位后轻滑把贴底的任务露出；签到页要，睡觉页气泡在上方不要。 */
  nudgeOnEntry?: boolean;
  /** 任务卡是否横排可横滑翻页；睡觉页气泡一屏放得下则不翻。 */
  carousel?: boolean;
  /** 面板内竖排长列表：当前屏无可执行卡时允许在面板内上滑查看更多任务（如做任务赚步数面板）。 */
  verticalScroll?: boolean;
  /**
   * 空列表复核帧数：这类页面的任务标题是动画/图片，端侧 OCR 时有时无，
   * 单帧未读取到不代表没有任务，停止前要多读几帧确认。签到页 DOM 文字稳定，不需要。
   */
  emptyProbeFrames?: number;
  /**
   * 本页是否用 completedTitles 按标题去重防重复执行，默认 true。
   * 靠按钮文案（去完成/已完成）或卡片消失判完成态的页面应设 false：
   * 这类页面已完成卡本就不会被解析成任务（按钮词表不含「已完成」），标题去重只会
   * 误杀「做完又轮换出同名新卡」的任务——签到页随机任务池、睡觉页气泡（做完消失）、
   * 看短剧面板（做完卡片消失/换新卡）都属此类，真机出现过卡还在却报「没有可做的任务了」。
   * 真正需要标题去重的是面板类任务（走路/摇一摇/打工面板）：key 含 Y 坐标且漏读灰色「已完成」。
   *
   * 注意这是「页面级」开关；随机池轮换任务（flower/search-flower 集花、browse 浏览精选）
   * 由主循环在任务级恒定豁免标题去重（见 loop.ts ROTATING_TASK_KINDS），不受本开关影响——
   * 打工/看短剧面板既需要给普通面板任务去重兜底，又不能误杀做完轮换出的同名卡。
   */
  dedupeByTitle?: boolean;
}

/** 解析后的任务。 */
export interface TaskSpec {
  /** card|<stableTitle>|<ordinal>#<progress> */
  key: string;
  title: string;
  /** 卡片按钮；页内计时条无按钮时为 undefined。读进度的锚点用它，不是点击目标。 */
  action?: ScreenNode;
  /** 点击目标：卡片标题节点。执行器进二级页时点它，不点「去完成」按钮。 */
  titleNode?: ScreenNode;
  kind: TaskKind;
  seconds: number;
  progress?: number;
  progressTotal?: number;
  skipReason?: string;
  /** 是否需要先点击 action 进入二级页；无按钮任务为 false。 */
  needsClick: boolean;
  /**
   * 每次入口运行只尝试一次，即使卡片还在列表里也不重复做。
   * 用于「商城体力卡」这类执行器内部已连做多轮、失败也不该在主循环重复循环的任务。
   */
  once?: boolean;
  /**
   * 每次入口运行最多尝试 N 次（卡片一直不消失时的安全阀）。
   * 用于面板集花这类可重复但有当日上限的任务，避免 OCR 漏读发奖时无限重做。
   */
  maxAttempts?: number;
}

/** 单个任务的执行结果。 */
export interface TaskResult {
  ok: boolean;
  kind: TaskKind;
  title: string;
  /** 完成依据：进度增长 / 卡片消失 / 已发奖 / 横幅 等。 */
  evidence: string;
  rewardSeen?: boolean;
  reason?: string;
}

/** 任务执行器签名：home 提供宿主页的回程判定，执行器不认具体页面文案。 */
export type TaskRunner<TParams extends BaseParams = BaseParams> = (
  ctx: import("@pilot/script-sdk").ScriptContext<TParams>,
  task: TaskSpec,
  before: PageSnapshot,
  home: TaskHome,
) => Promise<TaskResult>;

/** 结构化运行产出，供历史记录卡片与通知模板 `{{output.xxx}}` 使用。 */
export interface EntryOutput extends Record<string, unknown> {
  page: string;
  executed: number;
  okCount: number;
  failedCount: number;
  skipped: number;
  dryRun: boolean;
  aborted: boolean;
}

/** 入口返回形状；本期不涉及 waiting / claimed / nextRunAt。 */
export interface EntryResult {
  status: "done" | "blocked" | "skipped";
  reason?: string;
  summary: string;
  data?: {
    executed: number;
    skipped: number;
    results: TaskResult[];
  };
  output?: EntryOutput;
}
