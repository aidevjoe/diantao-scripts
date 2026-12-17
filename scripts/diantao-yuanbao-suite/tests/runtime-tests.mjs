/**
 * 核心运行时、通用面板解析与执行器状态机回归测试。
 * 通过 esbuild 编译后使用 mock ScriptContext 离线断言，覆盖真机易出错的状态机与边界条件。
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { resolve } from "node:path";

async function bundleAndImport(entryFile) {
  const res = await build({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    external: ["@pilot/script-sdk"],
  });
  const code = Buffer.from(res.outputFiles[0].text).toString("base64");
  return await import(`data:text/javascript;base64,${code}`);
}

function makeNode(text, x = 500, y = 500) {
  return {
    text,
    center: { x, y },
    bounds: [x - 40, y - 20, x + 40, y + 20],
    score: 0.95,
  };
}

function makeSnap(textsOrNodes, packageName = "com.taobao.live") {
  const nodes = textsOrNodes.map((item, idx) =>
    typeof item === "string" ? makeNode(item, 500, 400 + idx * 80) : item,
  );
  return {
    packageName,
    width: 1080,
    height: 2348,
    source: "ocr",
    nodes,
  };
}

function makeMockCtx(overrides = {}) {
  const storeData = new Map();
  const deviceCalls = [];
  const stepCalls = [];
  const stepStack = [];
  const controller = new AbortController();
  const frames = overrides.frames ? [...overrides.frames] : null;
  let lastFrame = frames?.[0] ?? makeSnap([]);

  const logApi = {
    info() {},
    debug() {},
    warn() {},
    error() {},
    act() {},
    decide() {},
    async step(title, fn, meta) {
      stepStack.push(title);
      const stepPath = stepStack.join(" / ");
      stepCalls.push({ title, stepPath, meta });
      try {
        return await fn();
      } finally {
        stepStack.pop();
      }
    },
    child() {
      return logApi;
    },
    redact() {},
  };

  return {
    ctx: {
      params: { dryRun: false, ...(overrides.params ?? {}) },
      signal: overrides.signal ?? controller.signal,
      run: {
        runId: "test-run",
        dryRun: Boolean(overrides.params?.dryRun),
        startedAt: Date.now(),
        targetKind: "device",
        targetId: "mock-device",
        pilotVersion: "0.5.0",
        setOutput() {},
        saveArtifact: async (name, content, mimeType = "text/plain") => ({
          artifactId: "mock-artifact",
          name,
          mimeType,
          sizeBytes: typeof content === "string" ? Buffer.byteLength(content) : content.byteLength,
        }),
      },
      log: logApi,
      sleep: async () => {},
      store: {
        get: async (k) => storeData.get(k),
        set: async (k, v) => {
          storeData.set(k, v);
        },
      },
      screen: {
        read:
          overrides.readScreen ??
          (async () => {
            if (frames && frames.length > 0) {
              lastFrame = frames.shift();
            }
            return lastFrame;
          }),
      },
      device: {
        click: async (x, y) => deviceCalls.push(["click", x, y]),
        swipe: async (...args) => deviceCalls.push(["swipe", ...args]),
        back: async () => deviceCalls.push(["back"]),
        inputText: async (t) => deviceCalls.push(["inputText", t]),
        pressKey: async (k) => deviceCalls.push(["pressKey", k]),
        app: { start: async (pkg) => deviceCalls.push(["app.start", pkg]) },
      },
    },
    storeData,
    deviceCalls,
    stepCalls,
    controller,
  };
}

export async function runRuntimeTests(suiteDir) {
  const screenMod = await bundleAndImport(resolve(suiteDir, "src/common/screen.ts"));
  const humanMod = await bundleAndImport(resolve(suiteDir, "src/common/human.ts"));
  const homeMod = await bundleAndImport(resolve(suiteDir, "src/common/home.ts"));
  const verifyMod = await bundleAndImport(resolve(suiteDir, "src/features/sign-in/verify.ts"));
  const storeMod = await bundleAndImport(resolve(suiteDir, "src/common/store.ts"));
  const loopMod = await bundleAndImport(resolve(suiteDir, "src/common/loop.ts"));
  const workCardsMod = await bundleAndImport(resolve(suiteDir, "src/features/work/cards.ts"));
  const walkCardsMod = await bundleAndImport(resolve(suiteDir, "src/features/walk/cards.ts"));
  const shakeCardsMod = await bundleAndImport(resolve(suiteDir, "src/features/shake/cards.ts"));
  const dramaCardsMod = await bundleAndImport(resolve(suiteDir, "src/features/drama/cards.ts"));
  const guardMod = await bundleAndImport(resolve(suiteDir, "src/common/guard.ts"));
  const videoMod = await bundleAndImport(resolve(suiteDir, "src/tasks/video.ts"));
  const liveMod = await bundleAndImport(resolve(suiteDir, "src/tasks/live.ts"));
  const browseMod = await bundleAndImport(resolve(suiteDir, "src/tasks/browse.ts"));
  const searchBrowseMod = await bundleAndImport(resolve(suiteDir, "src/tasks/search-browse.ts"));
  const flowerMod = await bundleAndImport(resolve(suiteDir, "src/tasks/flower.ts"));
  const pageDetectMod = await bundleAndImport(resolve(suiteDir, "src/common/page-detect.ts"));
  const wordsMod = await bundleAndImport(resolve(suiteDir, "src/features/sign-in/words.ts"));
  const dramaNavMod = await bundleAndImport(resolve(suiteDir, "src/features/drama/nav.ts"));
  const classifierMod = await bundleAndImport(resolve(suiteDir, "src/common/classifier.ts"));

  let passed = 0;
  const runCase = async (name, fn) => {
    await fn();
    passed += 1;
  };

  // 1. toPageSnapshot 去空格容错
  await runCase("toPageSnapshot 识别 OCR 带空格拆字标题", async () => {
    const snap = screenMod.toPageSnapshot(makeSnap(["签 到 赢 元 宝", "点 我 收 集"]));
    assert.equal(snap.has("签到赢元宝"), true);
    assert.ok(snap.find("点我收集"));
    assert.equal(snap.findAll("签到赢元宝").length, 1);
  });

  // 1a. 靠按钮/消失判完成态的页面禁用标题去重，否则做完轮换出的同名卡被误杀
  await runCase("签到页/睡觉页禁用标题去重，面板页保留", async () => {
    assert.equal(homeMod.SIGN_IN_HOME.dedupeByTitle, false, "签到随机任务池做完会轮换同名卡");
    assert.equal(homeMod.SLEEP_HOME.dedupeByTitle, false, "睡觉气泡做完消失、角标读不出");
    assert.equal(homeMod.WALK_PANEL_HOME.dedupeByTitle, undefined, "面板页仍靠标题去重兜底 OCR 漏读");
    assert.equal(homeMod.WORK_PANEL_HOME.dedupeByTitle, undefined, "打工得体力面板同样靠标题去重兜底");
    assert.equal(homeMod.DRAMA_HOME.dedupeByTitle, false, "看短剧页任务做完卡片消失，整页禁用去重");
  });

  // 1a-2. 随机池轮换的集花任务在任务级恒定豁免标题去重：
  // 打工得体力面板既要给普通面板任务去重兜底，又不能误杀做完轮换出的同名集花卡
  // （真机 script-1797302155506：做完一次「浏览并收集3朵花」后同名卡还在却报没任务）。
  await runCase("随机池轮换任务（集花/浏览）豁免标题去重，其余面板任务保留", async () => {
    assert.equal(loopMod.usesTitleDedupe({ kind: "flower" }), false, "做完后随机池轮换出同名新卡");
    assert.equal(loopMod.usesTitleDedupe({ kind: "search-flower" }), false, "搜索集花同样是轮换任务");
    assert.equal(loopMod.usesTitleDedupe({ kind: "browse" }), false, "浏览精选推荐60秒做完又发同名卡");
    assert.equal(loopMod.usesTitleDedupe({ kind: "search-browse" }), false, "搜索宝贝后浏览45秒做完轮换同名卡，被去重会报检查不到");
    assert.equal(loopMod.usesTitleDedupe({ kind: "video" }), true, "看视频等面板任务仍需去重兜底");
    // 线上 run script-1797450146851-11034f（魅族摇一摇）：做完一次「看直播60秒」后，
    // 随机池轮换出的同名新卡被标题去重误杀，回面板直接上滑报「翻到底部」。
    assert.equal(loopMod.usesTitleDedupe({ kind: "live" }), false, "无角标的看直播60秒随机池卡做完会轮换同名新卡");

    // 线上 run script-1797450146851-11034f 的 frame 33：做完一次后回面板，
    // 随机池轮换出的同名「看直播60秒」必须仍能被解析为可执行 live 卡（无 skipReason、无进度角标）。
    const node = (text, x, y, w = 300, h = 60) => ({
      text, center: { x, y }, bounds: [x - w / 2, y - h / 2, x + w / 2, y + h / 2], score: 1,
    });
    const panelSnap = screenMod.toPageSnapshot(makeSnap([
      node("做任务赚次数", 545, 651, 445, 71),
      node("看直播60秒", 305, 1207, 243, 62),
      node("去完成", 922, 1245, 141, 65),
      node("去支付宝蚂蚁森林(0/1)", 412, 1610, 451, 63),
      node("去完成", 928, 1649, 145, 64),
    ]));
    const liveCard = shakeCardsMod.parseShakePanelTasks(panelSnap).find((t) => t.title === "看直播60秒");
    assert.ok(liveCard, "回面板后的同名看直播卡必须能解析出来");
    assert.equal(liveCard.kind, "live");
    assert.equal(liveCard.skipReason, undefined, "不能带跳过原因");
    assert.ok(!liveCard.progress, "无进度角标才会走标题去重路径");
  });

  // 1b. 签到成功弹窗：必须「签到成功」+ 至少一条奖励/动作文案共现才算，单个词不误伤
  await runCase("isSignInSuccessDialog 共现判定且不误伤任务卡", async () => {
    const dialog = screenMod.toPageSnapshot(
      makeSnap(["签到赢元宝", "签到成功", "恭喜获得888元宝", "可提现", "做任务赚更多元宝"]),
    );
    assert.equal(guardMod.isSignInSuccessDialog(dialog), true);
    const onlyTitle = screenMod.toPageSnapshot(makeSnap(["签到赢元宝", "签到成功"]));
    assert.equal(guardMod.isSignInSuccessDialog(onlyTitle), false, "只有「签到成功」不算弹窗");
    const taskCard = screenMod.toPageSnapshot(
      makeSnap(["签到赢元宝", "今日签到成功得元宝", "去完成"]),
    );
    assert.equal(guardMod.isSignInSuccessDialog(taskCard), false, "任务卡文案不应误判");
  });

  // 直播弹窗统一 findImage 关窗：红包专属分支（点「领」/findRedPacketClaim）已删除，
  // 真机 frame 28 二次确认态按旧坐标 (800,1510) 死点「23:59后失效」文字的 bug 不再可能。
  await runCase("直播弹窗统一走 findImage，红包专属分支已移除", async () => {
    // 红包弹窗专属判定/定位函数应彻底移除，代码里不再有「点领」这条绕开 findImage 的路径。
    assert.equal(liveMod.isRedPacketPopup, undefined, "isRedPacketPopup 分支应已删除");
    assert.equal(liveMod.findRedPacketClaim, undefined, "findRedPacketClaim 分支应已删除");

    // 真机 2026-12-17 平板：红包弹窗底部 X 中心 (800,2104)，1600×2560 归一化 ≈ (0.5,0.822)。
    // findImage region 上限必须 > 0.822，否则 X 被排除、每帧 0 hit。
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync(resolve(suiteDir, "src/tasks/live.ts"), "utf8"),
    );
    const regionMatch = src.match(/POPUP_LOWER_CLOSE_REGION[^=]*=\s*\[([^\]]+)\]/);
    assert.ok(regionMatch, "应定义 POPUP_LOWER_CLOSE_REGION");
    const bounds = regionMatch[1].split(",").map((s) => Number(s.trim()));
    assert.ok(bounds[3] > 2104 / 2560, `region 下限 y=${bounds[3]} 必须覆盖底部 X(0.822)，否则 findImage 0 hit`);
    assert.equal(src.includes("templateBaseWidth: 1600"), true, "模板基准宽度须匹配 1600 真机，旧值 1080 会缩放失配");
    assert.equal(src.includes('mode: "mask"'), true, "透明模板须用 mask 模式匹配，避免背景干扰");
    // 阈值必须滤掉直播间常驻 X 的误命中（真机 0.72~0.77）同时保留真红包 X（1.000）。
    // 2026-12-17 run script-1797478309909：阈值 0.72 导致每帧误点常驻 X，看直播被拖到 80 秒。
    const thMatch = src.match(/threshold:\s*([\d.]+)/);
    assert.ok(thMatch, "应显式设置 findImage threshold");
    assert.ok(Number(thMatch[1]) > 0.77 && Number(thMatch[1]) <= 1.0,
      `threshold=${thMatch[1]} 须 >误命中0.77 且 ≤真红包X 1.0，否则误点常驻X或漏关真弹窗`);

    // 结构性防误点：主循环不能每帧无条件 findImage，否则未来任一低分命中都会死循环。
    // 必须(a)只在弹窗嫌疑（词表命中/倒计时漏读/不在直播间）时才找 X；
    // (b)同一 X 连点 3 次页面无变化就封禁，避免常驻装饰 X 被反复点击。
    assert.equal(src.includes("const popupSuspect = hasLivePopup(snap) || countdown === null || !inLiveRoom(snap)"), true,
      "findImage 必须有弹窗嫌疑门禁，禁止每帧无条件找 X");
    assert.equal(src.includes("imageCloseHits >= 3"), true,
      "同一 X 连续命中须有封禁保护，防止常驻装饰 X 被反复点击");
    assert.equal(src.includes("const hit = await closePopupByImage(ctx);\n      if (hit)"), true,
      "主循环 findImage 命中结果须拿到坐标以做重复点击判定");
  });

  // 2026-12-17 魅族真机：商品流顶部框从「搜索宝贝后浏览45秒」换成「搜索并收集2朵花+100元宝」，
  // 旧 findSearchBrowseBar 返回 null 直接跳过；新文案须由 findSearchCollectBar 认领走集花。
  await runCase("顶部搜索框集花新文案可识别，旧浏览框仍认", async () => {
    const node = (text, x, y) => ({ text, center: { x, y }, bounds: [x - 250, y - 40, x + 250, y + 40], score: 1 });
    // 真机 1080×2348：顶部框 y≈185，右侧「领元宝」，下方商品标题也含「收集」必须在顶部区域外排除。
    const snap = screenMod.toPageSnapshot({
      width: 1080,
      height: 2348,
      packageName: "com.taobao.live",
      source: "ocr",
      nodes: [
        node("搜索并收集2朵花+100元宝", 465, 185),
        node("领元宝", 949, 187),
        node("搜素并收集3朵花的商品标题", 300, 1600), // 顶部区域外，不能误命中
      ],
    });
    const collect = searchBrowseMod.findSearchCollectBar(snap);
    assert.ok(collect, "应识别顶部集花框");
    assert.equal(collect.center.y, 185, "命中顶部框，不是下方商品标题");
    assert.equal(searchBrowseMod.findSearchBrowseBar(snap), null, "集花框不应被当成浏览框");

    // OCR 形近变体「搜素并收集」也要认。
    const variant = screenMod.toPageSnapshot({
      width: 1080,
      height: 2348,
      packageName: "com.taobao.live",
      source: "ocr",
      nodes: [node("搜素并收集2朵花", 465, 185)],
    });
    assert.ok(searchBrowseMod.findSearchCollectBar(variant), "索→素变体应识别");

    // 2026-12-17 魅族真机实测：OCR 把整行拆成单字节点（截帧 11:40），
    // 「搜索并收集2朵花+100元宝」被读成 搜/索/并/收/集/2/朵/花/+/1/0/0/元/宝 单字，
    // 逐节点 includes 永远不匹配。须按同一行拼字识别。
    const ch = (text, x, w) => ({ text, center: { x, y: 191 }, bounds: [x - w / 2, 163, x + w / 2, 219], score: 1 });
    const splitSnap = screenMod.toPageSnapshot({
      width: 1080,
      height: 2348,
      packageName: "com.taobao.live",
      source: "ocr",
      nodes: [
        ch("搜", 236, 45), ch("索", 279, 48), ch("并", 322, 47), ch("收", 366, 45), ch("集", 409, 48),
        ch("2", 441, 28), ch("朵", 476, 48), ch("花", 520, 45), ch("+", 554, 28),
        ch("1", 578, 31), ch("0", 601, 28), ch("0", 627, 28), ch("元", 659, 48), ch("宝", 704, 48),
        { text: "O1CN01jIjgr5.png", center: { x: 935, y: 188 }, bounds: [911, 146, 959, 230], score: 1 },
        node("领元宝", 950, 191),
      ],
    });
    const split = searchBrowseMod.findSearchCollectBar(splitSnap);
    assert.ok(split, "拆成单字的真机帧也应识别顶部集花框");
    assert.equal(split.center.y, 191, "合成节点落在顶部框那一行");
    assert.ok(split.center.x > 200 && split.center.x < 450, `点击点应落在「搜索并收集」上，实际 x=${split.center.x}`);

    // 旧浏览框不能被集花识别抢走。
    const browseSnap = screenMod.toPageSnapshot({
      width: 1080,
      height: 2348,
      packageName: "com.taobao.live",
      source: "ocr",
      nodes: [node("搜索宝贝后浏览45秒+100元宝", 465, 185)],
    });
    assert.equal(searchBrowseMod.findSearchCollectBar(browseSnap), null, "浏览框不应被当成集花框");
    assert.ok(searchBrowseMod.findSearchBrowseBar(browseSnap), "浏览框仍由原函数识别");
  });

  // 浏览倒计时：右上角窄浮标十位易被 OCR 吞掉（真机 43→3、29→2），
  // 暴跌读数必须判为漏读，否则污染 lastCountdown 把 45 秒任务提前判完成。
  await runCase("isCountdownMisread 识别漏读暴跌，不影响正常递减与新一轮", async () => {
    assert.equal(browseMod.isCountdownMisread(43, 3), true, "两位数→个位：43→3 是十位漏读");
    assert.equal(browseMod.isCountdownMisread(29, 2), true, "两位数→个位：29→2 是十位漏读");
    assert.equal(browseMod.isCountdownMisread(15, 5), true, "边界：15→5 掉进个位低位");
    // 两位数之间的大跨度递减是真机 OCR 连续漏读浮泡后跳到真实值，绝不能拦。
    assert.equal(browseMod.isCountdownMisread(40, 28), false, "40→28 两位数递减正常");
    assert.equal(browseMod.isCountdownMisread(28, 24), false, "28→24 两位数递减正常");
    assert.equal(browseMod.isCountdownMisread(45, 38), false, "45→38 两位数递减正常");
    assert.equal(browseMod.isCountdownMisread(45, 41), false, "45→41 正常递减");
    // 尾声个位之间递减正常，不被当漏读，保证真到点能收尾。
    assert.equal(browseMod.isCountdownMisread(9, 3), false, "个位之间 9→3 正常");
    assert.equal(browseMod.isCountdownMisread(3, 2), false, "尾声 3→2 正常递减");
    assert.equal(browseMod.isCountdownMisread(2, 1), false, "尾声 2→1 正常递减");
    assert.equal(browseMod.isCountdownMisread(null, 45), false, "首次读数无参照不算漏读");
    // 新一轮跳升（3→29）走的是单独的 >+8 分支，不应被判成漏读。
    assert.equal(browseMod.isCountdownMisread(3, 29), false, "跳升不是漏读");
  });

  // 2. isWorkMainPage 必须排除打工任务面板态
  await runCase("isWorkMainPage 排除得体力面板态", async () => {
    const panelSnap = screenMod.toPageSnapshot(makeSnap(["做任务赚体力", "打工中"]));
    assert.equal(homeMod.isWorkPanelPage(panelSnap), true);
    assert.equal(homeMod.isWorkMainPage(panelSnap), false);
  });

  // 2b. 新版点淘归位：短剧频道也算首页、首页 banner「赚更多元宝」是元宝中心入口
  await runCase("归位：短剧频道识别为点淘首页且首页 banner 为元宝中心入口", async () => {
    // 顶部频道栏（关注/直播/推荐/短剧/视频）在 y≈100，短剧全屏页也算点淘首页。
    const topNodes = ["关注", "直播", "推荐", "短剧", "视频"].map((t, i) => makeNode(t, 400 + i * 120, 100));
    const dramaChannel = screenMod.toPageSnapshot(makeSnap([...topNodes, ...["看短剧赚元宝", "元宝可解锁短剧"].map((t, i) => makeNode(t, 300, 800 + i * 80))]));
    assert.equal(pageDetectMod.isDiantaoHome(dramaChannel), true, "短剧频道顶部有关注/直播/推荐，应识别为点淘首页");
    // 元宝中心 banner 入口词必须存在，且不同于判页用的 CENTER_PAGE_LABELS。
    assert.equal(wordsMod.HOME_CENTER_ENTRY_LABELS.includes("赚更多元宝"), true, "首页 banner 是进元宝中心的入口");
    assert.equal(wordsMod.CENTER_PAGE_LABELS.includes("赚更多元宝"), false, "banner 词不能混进判页词表，否则任务页会误判已到元宝中心");
    const bannerSnap = screenMod.toPageSnapshot(makeSnap([...topNodes, makeNode("赚元宝兑权益", 900, 300), makeNode("赚更多元宝", 900, 650)]));
    assert.equal(bannerSnap.has("赚更多元宝"), true, "首页信息流的 banner 按钮应可被识别");
  });

  // 真机 OCR 会把「已发奖」读成独立短节点「发奖」，完成判据须认，但长商品标题不误判。
  await runCase("集花发奖 OCR 漏「已」成「发奖」仍能识别，长商品标题不误判", async () => {
    const reward = screenMod.toPageSnapshot(makeSnap([
      makeNode("纸巾", 260, 190),
      makeNode("发奖", 590, 436),
      makeNode("清风抽纸加厚4层", 780, 670),
    ]));
    assert.equal(wordsMod.hasFlowerReward(reward), true, "独立「发奖」短节点应识别为已发奖");

    const noReward = screenMod.toPageSnapshot(makeSnap([
      makeNode("领奖中心天天发奖啦快来", 500, 700),
    ]));
    assert.equal(wordsMod.hasFlowerReward(noReward), false, "商品/活动长文案不应误判发奖");

    const full = screenMod.toPageSnapshot(makeSnap([makeNode("已发奖", 500, 436)]));
    assert.equal(wordsMod.hasFlowerReward(full), true, "完整「已发奖」仍应识别");
  });

  // 2c. 真机 OCR 会把整条频道栏并成一个节点，归位点「推荐」不能只做精确文本匹配。
  await runCase("归位：合并频道栏节点也能定位顶部「推荐」tab", async () => {
    const merged = {
      text: "关注直播推荐短剧视频",
      center: { x: 600, y: 180 },
      bounds: [200, 160, 1000, 200],
      score: 0.99,
    };
    const mergedSnap = screenMod.toPageSnapshot(makeSnap([merged, makeNode("第5集|剧情简介", 800, 900)]));
    const tab = dramaNavMod.findHomeTopTab(mergedSnap, "推荐");
    assert.ok(tab, "合并节点中应找到「推荐」");
    assert.equal(tab.text, "推荐");
    assert.equal(tab.center.x, 600, "「推荐」是第 3/5 个 tab，x 应落在节点正中");
    assert.equal(tab.center.y, 180);
    const splitSnap = screenMod.toPageSnapshot(makeSnap([makeNode("推荐", 600, 180)]));
    assert.equal(dramaNavMod.findHomeTopTab(splitSnap, "推荐")?.text, "推荐", "独立节点也应命中");
  });

  // 2d. 平板短剧面板：面板支持竖滑翻找；「看精彩内容30秒」是第三方广告，明确跳过不空滑。
  await runCase("短剧面板：竖滑开启且看精彩内容标的第三方广告被跳过", async () => {
    const classified = classifierMod.classifyTask("看精彩内容30秒");
    assert.equal(classified.kind, "manual", "看精彩内容30秒实际是快手极速版广告，必须跳过");
    assert.equal(classified.reason, "跳转第三方App，跳过");
    assert.equal(homeMod.DRAMA_HOME.verticalScroll, true, "短剧面板一屏放不下，必须允许上滑翻找");

    // 真机 frame 9：平板 1600 宽下标题到「去完成」横向距离 845~906px，800 会让配对全落空。
    const node = (text, x, y) => ({ text, center: { x, y }, bounds: [x - 200, y - 35, x + 200, y + 35], score: 1 });
    const snap = screenMod.toPageSnapshot(makeSnap([
      node("做任务得元宝", 360, 1682),
      node("随机任务", 154, 1828),
      node("玩1次猜价格", 461, 1880),
      node("去完成", 1367, 1936),
      node("+100猜价格赢海量元宝", 598, 1994),
      node("随机任务", 150, 2128),
      node("看精彩内容30秒", 522, 2180),
      node("去完成", 1369, 2234),
    ]));
    const parsed = dramaCardsMod.parseDramaTasks(snap);
    assert.ok(
      parsed.some((t) => t.title === "看精彩内容30秒" && t.skipReason === "跳转第三方App，跳过"),
      `真机短剧卡应解析出来并带跳过原因，实际: ${JSON.stringify(parsed.map((t) => [t.title, t.kind, t.skipReason]))}`,
    );
  });

  // 3. verifyTask 对各类型任务与非目标 App 的核验
  await runCase("verifyTask 正确核验 search-browse 与非目标 App", async () => {
    const appSnap = screenMod.toPageSnapshot(makeSnap(["签到赢元宝"]));
    const otherAppSnap = screenMod.toPageSnapshot(makeSnap([], "com.android.launcher"));
    const task = { key: "k1", title: "搜索宝贝后浏览45秒", kind: "search-browse", seconds: 45, needsClick: true };
    assert.equal(
      verifyMod.verifyTask(task, appSnap, appSnap, { ok: true, kind: "search-browse", title: task.title, evidence: "已发奖", rewardSeen: true }, homeMod.SIGN_IN_HOME),
      true,
    );
    assert.equal(
      verifyMod.verifyTask(task, appSnap, otherAppSnap, { ok: true, kind: "search-browse", title: task.title, evidence: "已发奖", rewardSeen: true }, homeMod.SIGN_IN_HOME),
      false,
    );
  });

  // 4. recordTaskRun 按 homeId 隔离 KV 键且 dryRun 不写库
  await runCase("recordTaskRun 按 homeId 隔离键且 dryRun 跳过写入", async () => {
    const { ctx, storeData } = makeMockCtx();
    await storeMod.recordTaskRun(ctx, "sign-in", { executed: 2 });
    await storeMod.recordTaskRun(ctx, "work-main", { executed: 1 });
    const keys = [...storeData.keys()];
    assert.equal(keys.length, 2);
    assert.ok(keys.some((k) => k.includes(":sign-in:")));
    assert.ok(keys.some((k) => k.includes(":work-main:")));

    const dry = makeMockCtx({ params: { dryRun: true } });
    await storeMod.recordTaskRun(dry.ctx, "sign-in", { executed: 1 });
    assert.equal(dry.storeData.size, 0);
  });

  // 5. runHomeTasks 过滤未实现任务类型且 dryRun 不触发设备动作
  await runCase("runHomeTasks 过滤未实现任务类型并按 home.id 记录", async () => {
    const homeSnap = makeSnap(["自定义页"]);
    const { ctx, storeData, deviceCalls } = makeMockCtx({
      params: { dryRun: true, taskKinds: ["guess_price"] },
      readScreen: async () => homeSnap,
    });
    const fakeHome = {
      id: "test-home",
      label: "测试页",
      isHome: () => true,
      route: [],
      parseTasks: () => [
        { key: "card|guess|0", title: "猜价格赢元宝", kind: "guess_price", seconds: 30, needsClick: true },
      ],
    };
    const res = await loopMod.runHomeTasks(ctx, {
      home: fakeHome,
      implementedKinds: new Set(["browse"]),
      initialSnap: screenMod.toPageSnapshot(homeSnap),
    });
    assert.equal(res.status, "done");
    assert.equal(res.data.executed, 0);
    assert.equal(deviceCalls.length, 0);
    assert.equal(storeData.size, 0);
  });

  // 6. runPhasedHomeTasks 面板优先顺序 + ctx.log.step 分层与结构化 output
  await runCase("runPhasedHomeTasks 根据初始帧优先执行所在面板并输出 step/output", async () => {
    const order = [];
    const { ctx, stepCalls } = makeMockCtx({ readScreen: async () => makeSnap(["PANEL_MARK"]) });
    const makeHome = (id, mark) => ({
      id,
      label: id,
      isHome: (s) => {
        if (s.has(mark)) {
          if (order[order.length - 1] !== id) order.push(id);
          return true;
        }
        return false;
      },
      route: [],
      parseTasks: () => [],
    });
    const res = await loopMod.runPhasedHomeTasks(ctx, {
      label: "测试双阶段",
      isPanelPage: (s) => s.has("PANEL_MARK"),
      mainLabel: "主页",
      mainHome: makeHome("main", "MAIN_MARK"),
      panelLabel: "面板",
      panelHome: makeHome("panel", "PANEL_MARK"),
      implementedKinds: new Set(["browse"]),
    });
    assert.equal(order[0], "panel");
    assert.equal(res.status, "done");
    assert.deepEqual(
      stepCalls.map((s) => s.title),
      ["面板（从当前停留页开始）", "主页"],
    );
    assert.deepEqual(res.output, {
      page: "测试双阶段",
      executed: 0,
      okCount: 0,
      failedCount: 0,
      skipped: 0,
      dryRun: false,
      aborted: false,
    });
  });

  // 7. 通用竖排面板解析器（打工 / 走路 / 摇一摇 / 短剧）回归
  await runCase("parseVerticalPanelTasks 正确解析四类竖排面板并排除已完成行", async () => {
    const workSnap = screenMod.toPageSnapshot(
      makeSnap([
        makeNode("看视频60秒(0/10)", 240, 1200),
        makeNode("去完成", 880, 1210),
        makeNode("查看3个优惠宝贝(3/3)", 240, 1400),
        makeNode("已完成", 880, 1410),
      ]),
    );
    const workTasks = workCardsMod.parseWorkPanelTasks(workSnap);
    assert.equal(workTasks.length, 1);
    assert.equal(workTasks[0].kind, "video");

    const walkSnap = screenMod.toPageSnapshot(
      makeSnap([
        makeNode("做任务赚步数", 540, 650),
        makeNode("看福利直播30秒", 260, 1100),
        makeNode("去完成", 880, 1120),
      ]),
    );
    assert.equal(walkCardsMod.parseWalkPanelTasks(walkSnap)[0]?.kind, "live");

    const shakeSnap = screenMod.toPageSnapshot(
      makeSnap([
        makeNode("做任务赚次数", 540, 650),
        makeNode("看直播60秒", 260, 1100),
        makeNode("去完成", 880, 1120),
      ]),
    );
    assert.equal(shakeCardsMod.parseShakePanelTasks(shakeSnap)[0]?.kind, "live");

    const dramaSnap = screenMod.toPageSnapshot(
      makeSnap([
        makeNode("做任务得元宝", 540, 1200),
        makeNode("逛直播60秒(0/10)", 260, 1360),
        makeNode("去完成", 880, 1380),
      ]),
    );
    assert.equal(dramaCardsMod.parseDramaTasks(dramaSnap)[0]?.kind, "live");
  });

  // 7b. 进度到顶(1/1)的任务，即使「已完成」按钮被 OCR 漏读，也不能被当成可执行任务复活。
  //     真机魅族走路面板：浏览元宝商城30秒(1/1) 被反复重做十几次，就是这个回退分支漏判。
  await runCase("parseWalkPanelTasks 排除进度到顶(1/1/10/10)的已完成卡", async () => {
    const snap = screenMod.toPageSnapshot(
      makeSnap([
        makeNode("做任务赚步数", 540, 650),
        // 1/1 已完成，按钮漏读（没有任何「去完成」节点）
        makeNode("浏览元宝商城30秒(1/1)", 260, 1100),
        // 10/10 已完成，按钮同样漏读
        makeNode("看视频60秒(10/10)", 260, 1300),
        // 真正的待办：0/1，带「去完成」
        makeNode("逛一逛淘宝闪购果园(0/1)", 260, 1500),
        makeNode("去完成", 880, 1510),
      ]),
    );
    const tasks = walkCardsMod.parseWalkPanelTasks(snap);
    const titles = tasks.map((t) => t.title);
    assert.equal(
      titles.some((t) => t.includes("浏览元宝商城30秒")),
      false,
      "1/1 的任务不应复活成可执行任务",
    );
    assert.equal(
      titles.some((t) => t.includes("看视频60秒")),
      false,
      "10/10 的任务不应复活成可执行任务",
    );
    assert.equal(
      titles.some((t) => t.includes("闪购果园")),
      true,
      "0/1 的待办任务应正常保留",
    );

    // 进行中的进度（未到顶）必须保留：任务做完会重置(如 10/10→0/10)，
    // 若把带进度的任务也当成「已完成」排除，重置后的新一轮就永远做不了。
    const inProgressSnap = screenMod.toPageSnapshot(
      makeSnap([
        makeNode("做任务赚步数", 540, 650),
        makeNode("看视频60秒(0/10)", 260, 1100),
        makeNode("去完成", 880, 1110),
        makeNode("逛店30秒(3/6)", 260, 1300),
        makeNode("去完成", 880, 1310),
      ]),
    );
    const inProgress = walkCardsMod.parseWalkPanelTasks(inProgressSnap).map((t) => t.title);
    assert.equal(inProgress.some((t) => t.includes("0/10")), true, "0/10 进行中应保留（重置后可继续）");
    assert.equal(inProgress.some((t) => t.includes("3/6")), true, "3/6 进行中应保留");
  });

  // 8. runVideo 状态机：倒计时 → 发奖文案 → 回宿主页
  await runCase("runVideo 识别发奖文案并安全返回", async () => {
    const { ctx, deviceCalls } = makeMockCtx({
      frames: [
        makeSnap(["30秒后发放奖励"]),
        makeSnap(["奖励已到账"]),
        makeSnap(["短视频流过渡帧"]),
        makeSnap(["签到赢元宝"]),
      ],
    });
    const res = await videoMod.runVideo(
      ctx,
      { key: "v1", title: "看视频60秒", kind: "video", seconds: 60, needsClick: false },
      screenMod.toPageSnapshot(makeSnap(["签到赢元宝"])),
      homeMod.SIGN_IN_HOME,
    );
    assert.equal(res.ok, true);
    assert.equal(res.rewardSeen, true);
    assert.ok(deviceCalls.some((c) => c[0] === "back"));
  });

  // 9. runLive 状态机：弹窗遮挡 → 捕获减时意图 → 清弹窗 → 上滑减时 → 发奖
  await runCase("runLive 在弹窗后补做上滑减时并完成", async () => {
    const { ctx, deviceCalls } = makeMockCtx({
      frames: [
        // 首帧：同时出现弹窗与上滑减时提示
        makeSnap(["恭喜抢到", "领取并使用", "上滑完成任务减时长", "30秒后完成"]),
        // clearLivePopup 点击领取并使用后
        makeSnap(["30秒后完成"]),
        // 执行上滑减时后（倒计时少 10s + toast）
        makeSnap(["成功上滑，减10s已生效", "20秒后完成"]),
        // 发奖完成
        makeSnap(["奖励已发放"]),
        // 返回宿主页
        makeSnap(["签到赢元宝"]),
      ],
    });
    const res = await liveMod.runLive(
      ctx,
      { key: "l1", title: "看直播60秒", kind: "live", seconds: 60, needsClick: false },
      screenMod.toPageSnapshot(makeSnap(["签到赢元宝"])),
      homeMod.SIGN_IN_HOME,
    );
    assert.equal(res.ok, true);
    assert.equal(res.rewardSeen, true);
    assert.ok(deviceCalls.some((c) => c[0] === "swipe"));
  });

  // 10. runBrowseCore 状态机：角标到顶完成 & 遇验证码立即停止
  await runCase("runBrowseCore 角标到顶完成且遇验证码立即停止", async () => {
    const { ctx } = makeMockCtx({
      frames: [
        makeSnap(["滑动浏览30秒 (0/2)"]),
        makeSnap(["滑动浏览20秒 (1/2)"]),
        makeSnap(["滑动浏览10秒 (2/2)"]),
        makeSnap(["签到赢元宝"]),
      ],
    });
    const res = await browseMod.runBrowseCore(
      ctx,
      { key: "b1", title: "滑动浏览30秒(0/2)", kind: "browse", seconds: 30, progress: 0, progressTotal: 2, needsClick: false },
      screenMod.toPageSnapshot(makeSnap(["签到赢元宝"])),
      homeMod.SIGN_IN_HOME,
      { skipBackToTop: true },
    );
    assert.equal(res.ok, true);
    assert.equal(res.rewardSeen, true);

    const captchaMock = makeMockCtx({
      frames: [makeSnap(["请拖动下方滑块完成验证"])],
    });
    const abortedRes = await browseMod.runBrowseCore(
      captchaMock.ctx,
      { key: "b2", title: "滑动浏览30秒", kind: "browse", seconds: 30, needsClick: false },
      screenMod.toPageSnapshot(makeSnap(["签到赢元宝"])),
      homeMod.SIGN_IN_HOME,
      { skipBackToTop: true },
    );
    assert.equal(abortedRes.ok, false);
    assert.equal(abortedRes.reason, "命中风控限制，已停止");
    assert.equal(captchaMock.deviceCalls.length, 0);
  });

  // 11. runFlower 状态机：点击「点我收集」→ 出现「已发奖」→ 返回
  await runCase("runFlower 点击收集直到已发奖", async () => {
    const { ctx, deviceCalls } = makeMockCtx({
      frames: [
        makeSnap(["集花领68元宝", "点我收集"]),
        makeSnap(["已发奖"]),
        makeSnap(["签到赢元宝"]),
      ],
    });
    const res = await flowerMod.runFlower(
      ctx,
      { key: "f1", title: "浏览并收集2朵花", kind: "flower", seconds: 60, needsClick: false },
      screenMod.toPageSnapshot(makeSnap(["签到赢元宝"])),
      homeMod.SIGN_IN_HOME,
    );
    assert.equal(res.ok, true);
    assert.equal(res.rewardSeen, true);
    assert.ok(deviceCalls.some((c) => c[0] === "click"));
  });

  // 12. planSwipeGesture：四类场景严格落在安全区内且起终点/滑距/时长具备随机性
  await runCase("planSwipeGesture 严格守住安全区且生成多样化手势", async () => {
    const width = 1080;
    const height = 2400;
    const kinds = ["browse", "video", "gap", "mall"];
    for (const kind of kinds) {
      const cfg = humanMod.SWIPE_PROFILES[kind];
      const seenStarts = new Set();
      const seenDurations = new Set();
      for (let i = 0; i < 60; i += 1) {
        const g = humanMod.planSwipeGesture(width, height, kind);
        assert.ok(g.x1 >= Math.floor(width * cfg.xRange[0]) && g.x1 <= Math.ceil(width * cfg.xRange[1]), `${kind} x1 越界: ${g.x1}`);
        assert.ok(g.x2 >= Math.floor(width * cfg.xClamp[0]) && g.x2 <= Math.ceil(width * cfg.xClamp[1]), `${kind} x2 越界: ${g.x2}`);
        assert.ok(g.y1 >= Math.floor(height * cfg.y1Range[0]) && g.y1 <= Math.ceil(height * cfg.y1Range[1]), `${kind} y1 越界: ${g.y1}`);
        assert.ok(g.y2 >= Math.floor(height * cfg.y2Range[0]) && g.y2 <= Math.ceil(height * cfg.y2Range[1]), `${kind} y2 越界: ${g.y2}`);
        assert.ok(g.y1 > g.y2, `${kind} 必须为上滑`);
        seenStarts.add(`${g.x1},${g.y1}`);
        seenDurations.add(g.durationSec);
      }
      assert.ok(seenStarts.size > 10, `${kind} 起终点应随机分布`);
      assert.ok(seenDurations.size > 3, `${kind} 滑动时长应随机分布`);
    }
  });

  // 13. nextHumanDelayMs：在时间段内随机采样且支持低概率长停顿
  await runCase("nextHumanDelayMs 在时间段内随机采样并遵守边界", async () => {
    const samples = new Set();
    for (let i = 0; i < 50; i += 1) {
      const ms = humanMod.nextHumanDelayMs(650, 2200);
      assert.ok(ms >= 650 && ms <= 2200, `延迟越界: ${ms}`);
      samples.add(ms);
    }
    assert.ok(samples.size > 15, "随机间隔应具备多样性");

    const withPause = humanMod.nextHumanDelayMs(650, 2200, {
      longPauseChance: 1,
      longPauseExtraMs: [600, 1300],
    });
    assert.ok(withPause >= 1250 && withPause <= 3500, `含停顿延迟越界: ${withPause}`);
  });

  // 14. backUntil 业务层回退：离开确认弹窗、iOS 禁用侧滑的 H5 页头返回区与停滞保护
  await runCase("backUntil 退出时自动确认离开弹窗，且侧滑不动时回退点页头返回区", async () => {
    // 场景 A：返回弹出「确定要离开吗 / 残忍离开」时点残忍离开并到达目标页
    const leaveMock = makeMockCtx({
      frames: [
        makeSnap(["看直播中"]),
        makeSnap(["确定要离开吗", "继续做任务", makeNode("残忍离开", 320, 1420)]),
        makeSnap(["签到赢元宝"]),
      ],
    });
    const resLeave = await screenMod.backUntil(
      leaveMock.ctx,
      (s) => s.has("签到赢元宝"),
      "测试退出直播",
      { skipEntryProbe: true, settleFrames: 1, intervalMs: 10 },
    );
    assert.equal(resLeave.reached, true);
    assert.ok(leaveMock.deviceCalls.some((c) => c[0] === "back"));
    assert.ok(leaveMock.deviceCalls.some((c) => c[0] === "click" && c[1] === 320 && c[2] === 1420));

    // 场景 B：iOS 走路 H5 页禁用边缘侧滑（指纹不变），自动点顶部标题左侧返回区，再点「确认离开」后退回目标页
    const walkH5Frame = makeSnap([
      makeNode("走路赚元宝", 540, 170),
      makeNode("现在可走", 540, 900),
      makeNode("出发", 540, 1200),
      makeNode("赚步数", 900, 1800),
      // 正文里的「返回顶部」不能被误当成顶部返回按钮
      makeNode("返回顶部", 920, 1950),
    ]);
    assert.equal(screenMod.findTopLeftBackButton(screenMod.toPageSnapshot(walkH5Frame)), null);
    const h5Mock = makeMockCtx({
      frames: [
        walkH5Frame, // 入口帧
        walkH5Frame, // 第一次 back() 侧滑后页面没动
        makeSnap(["确定离开", makeNode("确认离开", 360, 1400)]), // 点页头左上角后弹出确认离开
        makeSnap(["元宝中心"]), // 点确认离开后退回元宝中心
      ],
    });
    const resH5 = await screenMod.backUntil(
      h5Mock.ctx,
      (s) => s.has("元宝中心"),
      "测试退出走路页",
      { skipEntryProbe: true, settleFrames: 1, intervalMs: 10 },
    );
    assert.equal(resH5.reached, true);
    const headerClick = h5Mock.deviceCalls.find((c) => c[0] === "click" && c[2] === 170);
    assert.ok(headerClick, "应点击顶部标题同行的左侧返回区");
    assert.ok(headerClick[1] < 400, "返回点应在标题左侧");
    assert.ok(h5Mock.deviceCalls.some((c) => c[0] === "click" && c[1] === 360 && c[2] === 1400));

    // 场景 C：确实退不动（如已在根页）时仍触发 stallLimit 停止，不无限循环
    const stuckFrame = makeSnap(["点淘首页"]);
    const stuckMock = makeMockCtx({
      readScreen: async () => stuckFrame,
    });
    const resStuck = await screenMod.backUntil(
      stuckMock.ctx,
      (s) => s.has("签到赢元宝"),
      "测试根页停止",
      { skipEntryProbe: true, settleFrames: 1, intervalMs: 10, maxBacks: 5, stallLimit: 2 },
    );
    assert.equal(resStuck.reached, false);
    assert.equal(resStuck.stopped, "stalled");
    assert.equal(resStuck.backs, 2);
  });

  // 15. runPhasedHomeTasks 嵌套 ctx.log.step 路径与任务级结构化 output
  await runCase("runPhasedHomeTasks 执行任务时产生嵌套 step 路径并汇总 output", async () => {
    let taskDone = false;
    const { ctx, stepCalls } = makeMockCtx({
      params: { dryRun: true },
      frames: [
        makeSnap(["PANEL_MARK"]), // initialSnap
        makeSnap(["PANEL_MARK"]), // 执行前重读帧
        makeSnap(["PANEL_MARK"]), // after 帧
        makeSnap(["PANEL_MARK"]), // 下一轮确认无任务
      ],
    });
    const panelHome = {
      id: "panel",
      label: "面板",
      isHome: (s) => s.has("PANEL_MARK"),
      route: [],
      parseTasks: () =>
        taskDone
          ? []
          : [
              {
                key: "card|video|0",
                title: "看视频60秒",
                kind: "video",
                seconds: 60,
                needsClick: false,
                once: true,
              },
            ],
    };
    const mainHome = {
      id: "main",
      label: "主页",
      isHome: () => false,
      route: [],
      parseTasks: () => [],
    };
    const origStep = ctx.log.step;
    ctx.log.step = async (title, fn, meta) => {
      if (title.startsWith("第 1 项：")) taskDone = true;
      return await origStep(title, fn, meta);
    };
    const res = await loopMod.runPhasedHomeTasks(ctx, {
      label: "测试嵌套步骤",
      isPanelPage: (s) => s.has("PANEL_MARK"),
      mainLabel: "主页",
      mainHome,
      panelLabel: "面板",
      panelHome,
      implementedKinds: new Set(["video"]),
    });
    assert.equal(res.status, "done");
    assert.ok(
      stepCalls.some(
        (s) => s.stepPath === "面板（从当前停留页开始） / 第 1 项：看视频60秒",
      ),
      `未命中预期嵌套 stepPath: ${JSON.stringify(stepCalls)}`,
    );
    assert.equal(res.output?.executed, 1);
    assert.equal(res.output?.dryRun, true);
  });

  // 16. 「限时看视频福利」诱导弹窗：findImage 命中专用白色 X 模板关闭，未命中按固定比例回退，不再重复循环
  await runCase("限时看视频福利弹窗 X 关闭（findImage + 比例回退），不误判完成", async () => {
    const dialogSnap = screenMod.toPageSnapshot(
      makeSnap(["睡觉赚元宝", "限时看视频福利", "看30秒视频立得", "立即领奖"]),
    );
    assert.equal(guardMod.isBonusVideoDialog(dialogSnap), true);
    // 只有标题、没有副文案时不能误判（避免单条文案误伤正常任务卡）。
    assert.equal(guardMod.isBonusVideoDialog(screenMod.toPageSnapshot(makeSnap(["睡觉赚元宝"]))), false);

    let findImageCalls = 0;
    const imageHit = { center: { x: 1272, y: 513 }, score: 0.92, scale: 1, mode: "mask", bounds: [1210, 451, 1334, 575] };
    const mock = makeMockCtx({ params: { dryRun: false } });
    mock.ctx.screen.findImage = async (template, opts) => {
      findImageCalls += 1;
      assert.equal(template, "assets/bonus-close.png");
      assert.equal(opts.mode, "mask", "透明模板必须用 mask 模式，背景不参与匹配");
      assert.ok(opts.region && opts.region[0] > 0.6, "X 必须在右上角区域查找");
      return imageHit;
    };
    const result = await guardMod.applyGuards(mock.ctx, dialogSnap);
    assert.equal(result, "handled");
    assert.equal(findImageCalls, 1);
    assert.ok(
      mock.deviceCalls.some((c) => c[0] === "click" && c[1] === 1272 && c[2] === 513),
      `未点击 X 坐标: ${JSON.stringify(mock.deviceCalls)}`,
    );

    // findImage 未命中时按固定比例 (0.795, 0.20) 回退点击，不再每帧重复循环。
    const missMock = makeMockCtx({ params: { dryRun: false } });
    missMock.ctx.screen.findImage = async () => null;
    const missResult = await guardMod.applyGuards(missMock.ctx, dialogSnap);
    assert.equal(missResult, "handled");
    assert.ok(
      missMock.deviceCalls.some((c) => c[0] === "click" && Math.abs(c[1] - 1080 * 0.795) < 2 && Math.abs(c[2] - 2348 * 0.2) < 2),
      `未回退点击 X: ${JSON.stringify(missMock.deviceCalls)}`,
    );
  });

  // 17. 点淘限流页：限流文案 + 重试提示共现时立即停止，不做任何点击/滑动。
  await runCase("applyGuards 识别访问频率限制并停止", async () => {
    const limitedSnap = screenMod.toPageSnapshot(
      makeSnap(["亲，访问太频繁，请稍后重试。", "点我反馈"]),
    );
    assert.equal(guardMod.hasRiskLimit(limitedSnap), true);
    assert.equal(
      guardMod.hasRiskLimit(screenMod.toPageSnapshot(makeSnap(["睡觉赚元宝", "请稍后重试"]))),
      false,
      "只有重试提示、没有限流文案时不能误判",
    );
    assert.equal(
      guardMod.hasRiskLimit(screenMod.toPageSnapshot(makeSnap(["访问太频繁", "请稍后重试"]))),
      false,
      "限流文案与重试提示分散在不同节点时不能误判",
    );

    const mock = makeMockCtx({ params: { dryRun: false } });
    const result = await guardMod.applyGuards(mock.ctx, limitedSnap);
    assert.equal(result, "stop");
    assert.equal(mock.deviceCalls.length, 0, `限流页不应产生设备操作: ${JSON.stringify(mock.deviceCalls)}`);
  });

  console.log(`runtime-tests 回归: ${passed}/${passed} 通过, 0 失败`);
}
