/**
 * parseSleepTasks 离线回归用例：睡觉页气泡以纯 OCR 读取，节点坐标逐帧抖动。
 * 每个用例给出一组 ScreenNode，断言解析出的任务标题/kind 集合。
 *
 * 真机背景：「浏览并收集3朵花」标题在 x≈281，
 * 奖励节点「5000/元宝」却抖到 x≈141 的邻列、y 落在标题下方，
 * hasRewardAbove 判成商品文案丢弃 → 解析帧有卡、重读帧丢卡 → 连续 3 次误判为无任务。
 * 修法：已知任务类型（flower/video/live…）不强制奖励节点同列正上方。
 */

function node(text, x, y) {
  return {
    text,
    contentDesc: "",
    center: { x, y },
    bounds: [x - 60, y - 15, x + 60, y + 15],
    source: "ocr",
    score: 0.9,
  };
}

const base = [
  node("00:40", 139, 63),
  node("睡觉赚元宝", 274, 182),
  node("更多", 1002, 180),
  node("新气泡6点刷新", 882, 852),
];

export const SLEEP_CASES = [
  {
    name: "奖励节点抖到邻列，浏览并收集3朵花仍要识别为 flower",
    nodes: [
      ...base,
      node("浏览并收集", 282, 510),
      node("3朵花", 280, 543),
      // 奖励落在左邻列、标题下方——旧 hasRewardAbove 会误杀
      node("0/20", 169, 583),
      node("5000", 141, 622),
      node("元宝", 143, 663),
      node("注册万豪领", 137, 726),
      node("元宝", 137, 765),
    ],
    expect: [
      { title: "浏览并收集3朵花", kind: "flower" },
      { title: "注册万豪领", kind: "manual" },
    ],
  },
  {
    name: "奖励节点在同列正上方，行为不变",
    nodes: [
      ...base,
      node("元宝", 280, 400),
      node("5000", 280, 440),
      node("浏览并收集", 282, 510),
      node("3朵花", 280, 543),
    ],
    expect: [{ title: "浏览并收集3朵花", kind: "flower" }],
  },
  {
    name: "商品文案不会被误判为可执行任务",
    nodes: [
      ...base,
      node("骆驼户外登山", 285, 200),
      node("俏薇妮睡衣", 791, 200),
    ],
    expect: [],
  },
];
