/**
 * 真机 OCR 样本集：历次调试中积累的真实标题（来自日志证据帧 / 真机截图）。
 *
 * 用途：
 *  1. classifyTask 回归——改词表/分类器后必须全部符合预期，防止改一个漏一个。
 *  2. 结构化回退验证——同一任务的多种形近变体都归到同一 kind。
 *
 * 格式：{ title, kind, why }
 *   title  —— 真机 OCR 原文（含形近误识，不要"美化"成正确文案）
 *   kind   —— 期望分类；"manual" 表示应跳过（第三方/答题/下单/未知）
 *   why    —— 来源说明（哪个 run / 截图 / 变体规律）
 *
 * 新增真机变体时：在这里加一行 + 跑 npm test。若失败，先修 classifyTask 再发布。
 */
export const CLASSIFY_CASES = [
  // ===== 看视频（video）——频字的各种形近误识 =====
  { title: "看视频60秒(8/10)", kind: "video", why: "标准" },
  { title: "Q看视颜60秒(8/10)", kind: "video", why: "1.9.6 run: 频→颜" },
  { title: "Q看视60秒(8/10)", kind: "video", why: "1.10.2 run: 频整字丢失" },
  { title: "看视頻60秒", kind: "video", why: "频→頻(繁体)" },
  { title: "春视频60秒", kind: "video", why: "领元宝兑权益: 看→春" },
  { title: "看直择60秒", kind: "video", why: "领元宝兑权益: 频→择" },
  { title: "春初频60秒", kind: "video", why: "看→春 + 视频→初频" },
  { title: "看初频60秒", kind: "video", why: "视频→初频" },

  // ===== 看直播（live）——直播二字的各种形近误识 =====
  { title: "看直播60秒(9/15)", kind: "live", why: "标准" },
  { title: "看直真播60秒", kind: "live", why: "直播中间插真字" },
  { title: "看直搭60秒(9/15)", kind: "live", why: "1.10.5 run: 播→搭" },
  { title: "看重搔60秒", kind: "live", why: "播→搔" },
  { title: "看重擂60秒(2/15)", kind: "live", why: "1.11.2 run: 播→擂" },
  { title: "看重播60秒(3/15)", kind: "live", why: "1.11.5 run: 直播→重播" },
  { title: "看黄金8点档直播", kind: "live", why: "特殊直播入口" },
  { title: "看黄金8点档直播3分钟(0/7)", kind: "live", why: "走路赚元宝面板真机样本" },
  { title: "看福利直播30秒", kind: "live", why: "走路赚元宝面板真机样本" },
  { title: "逛直播60秒(0/10)", kind: "live", why: "看短剧赚元宝真机样本" },

  // ===== 搜索宝贝并收集花朵（search-flower）——必须用搜索执行器，不能落通用 flower =====
  { title: "搜索宝贝并收集2朵花", kind: "search-flower", why: "标准" },
  { title: "搜素宝贝井收集2朵花", kind: "search-flower", why: "1.9.7 run: 索→素 并→井" },
  { title: "搜素宝贝并收集2朵花", kind: "search-flower", why: "索→素" },
  { title: "搜索宝贝井收集2朵花", kind: "search-flower", why: "并→井" },
  // 2026-12-17 魅族真机：商品流顶部框新文案（旧为「搜索宝贝后浏览45秒」），
  // 必须归 search-flower，不能被泛化词「搜索」归成 manual 跳过。
  { title: "搜索并收集2朵花+100元宝", kind: "search-flower", why: "魅族顶部框新文案" },
  { title: "搜索并收集2朵花", kind: "search-flower", why: "顶部框无奖励后缀" },
  { title: "搜素并收集2朵花", kind: "search-flower", why: "索→素" },

  // ===== 浏览并收集花朵（flower）=====
  { title: "浏览并收集3朵花", kind: "flower", why: "标准" },
  { title: "浏览井收集3朵花", kind: "flower", why: "并→井" },
  { title: "浏政并收集3朵花", kind: "flower", why: "览→政" },

  // ===== 滑动浏览（browse）——奖励图标 e/●/◆ 抖动不应影响分类 =====
  { title: "滑动浏览30秒+50(3/6)", kind: "browse", why: "标准" },
  { title: "滑动浏览30秒e+50(3/6)", kind: "browse", why: "1.11.0 run: 奖励图标→e" },
  { title: "滑动浏览30秒●+50(3/6)", kind: "browse", why: "1.11.0 run: 奖励图标→●" },
  { title: "搜索宝贝后浏览45秒+100元宝", kind: "search-browse", why: "探针 9132: 先搜索再浏览，非直接无效滑动的 browse" },
  { title: "接素宝贝后浏览45秒+100元宝", kind: "search-browse", why: "探针 9132 原文: 搜索→接素" },
  { title: "搜素宝贝后浏览45秒", kind: "search-browse", why: "搜索→搜素变体" },
  { title: "浏览精选推荐60秒", kind: "browse", why: "看短剧赚元宝真机样本" },
  { title: "浏览元宝商城30秒(0/1)", kind: "browse", why: "走路赚元宝面板真机样本" },
  { title: "浏览上新好物60秒", kind: "browse", why: "走路赚元宝面板真机样本" },

  // ===== 查看优惠宝贝（browse-detail）=====
  { title: "査看3个优惠宝贝(3/3)", kind: "browse-detail", why: "查→査" },

  // ===== 应跳过（manual）——第三方App / 答题 / 下单 / 未知 =====
  { title: "去玩1次猜价格游戏", kind: "manual", why: "答题" },
  { title: "去玩1次猜情价格游戏", kind: "manual", why: "价格→情价格" },
  { title: "逛一逛芭芭农场(0/1)", kind: "manual", why: "第三方App" },
  { title: "去百度极速版领钱(0/1)", kind: "manual", why: "第三方App" },
  { title: "去头条极速版赚现金(0/1)", kind: "manual", why: "第三方App" },
  { title: "头条极遠", kind: "manual", why: "速版→遠" },
  { title: "去蚂蚁庄园喂鸡(0/1)", kind: "manual", why: "第三方App" },
  { title: "饿了么果园", kind: "manual", why: "第三方App" },
  { title: "注册万豪领步数(0/1)", kind: "manual", why: "走路赚元宝第三方注册" },
  { title: "去飞猪领现金红包(0/1)", kind: "manual", why: "走路赚元宝第三方App" },
  { title: "逛一逛淘宝闪购果园(0/1)", kind: "manual", why: "走路赚元宝第三方活动" },
  { title: "去同程旅行签到换现金(0/1)", kind: "manual", why: "走路赚元宝第三方App" },
  { title: "注册万豪领次数(0/20)", kind: "manual", why: "摇一摇赚元宝第三方注册" },
  { title: "去支付宝蚂蚁庄园喂鸡(0/1)", kind: "manual", why: "摇一摇赚元宝第三方App" },
  { title: "去头条极速版刷视频(0/1)", kind: "manual", why: "摇一摇赚元宝第三方App" },
  { title: "去京东金融领福利(0/1)", kind: "manual", why: "摇一摇赚元宝第三方App" },
  { title: "去大众点评赢免单(0/1)", kind: "manual", why: "摇一摇赚元宝第三方App" },
  { title: "买一件精选好物(0/3)", kind: "manual", why: "摇一摇赚元宝需下单" },
  { title: "元宝商城下单(0/1)+388", kind: "manual", why: "需下单" },
  { title: "元宝商坡下单(0/1)+388", kind: "manual", why: "1.9.5 run: 城→坡" },
  { title: "搜索并带走喜欢的宝贝(0/1)", kind: "manual", why: "需搜索后答题" },
  { title: "看福利视频30秒", kind: "manual", why: "福利视频需手动操作" },
  { title: "看福利小视频30秒", kind: "manual", why: "福利小视频需手动操作" },
  { title: "去微信浏览20秒", kind: "manual", why: "跳转微信" },

  // ===== 边界：空/纯符号不应被误判为可执行任务 =====
  { title: "", kind: "manual", why: "空标题" },
  { title: "•·+100元宝", kind: "manual", why: "纯符号开头" },

  // ===== 结构化回退：别名未登记的「新」形近变体仍要归类 =====
  // 这些写法刻意不在上面的别名表里，验证字簇回退能覆盖未来没补过的 OCR 变体。
  { title: "看重笛60秒(4/15)", kind: "live", why: "回退-播→笛(新变体)" },
  { title: "看直播60秒(7/15)", kind: "live", why: "回退-直播形态重组" },
  { title: "看视颜60秒(2/10)", kind: "video", why: "回退-频→颜" },
  { title: "看初频60秒(5/10)", kind: "video", why: "回退-视频→初频" },

  // ===== 回退防误伤：无「看+秒」计时结构，或字簇证据不足，必须保持 manual =====
  { title: "30秒领100元宝", kind: "manual", why: "防误伤-有秒无看" },
  { title: "看见福利60秒", kind: "manual", why: "防误伤-有看有秒但无字簇证据" },
  { title: "看播视颜60秒", kind: "manual", why: "防误伤-live+video双簇命中,证据冲突放弃" },
  { title: "去玩1次猜价格游戏60秒", kind: "manual", why: "防误伤-第三方答题卡" },
];
