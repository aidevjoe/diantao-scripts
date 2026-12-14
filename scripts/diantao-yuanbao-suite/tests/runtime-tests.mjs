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
  const videoMod = await bundleAndImport(resolve(suiteDir, "src/tasks/video.ts"));
  const liveMod = await bundleAndImport(resolve(suiteDir, "src/tasks/live.ts"));
  const browseMod = await bundleAndImport(resolve(suiteDir, "src/tasks/browse.ts"));
  const flowerMod = await bundleAndImport(resolve(suiteDir, "src/tasks/flower.ts"));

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

  // 2. isWorkMainPage 必须排除打工任务面板态
  await runCase("isWorkMainPage 排除得体力面板态", async () => {
    const panelSnap = screenMod.toPageSnapshot(makeSnap(["做任务赚体力", "打工中"]));
    assert.equal(homeMod.isWorkPanelPage(panelSnap), true);
    assert.equal(homeMod.isWorkMainPage(panelSnap), false);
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

  // 10. runBrowseCore 状态机：角标到顶完成 & 遇验证码立即停手
  await runCase("runBrowseCore 角标到顶完成且遇验证码立即停手", async () => {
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
    assert.equal(abortedRes.reason, "验证码停手");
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

  // 14. backUntil 业务层兜底：离开确认弹窗、iOS 禁用侧滑的 H5 页头返回区与停滞保护
  await runCase("backUntil 退出时自动确认离开弹窗，且侧滑不动时兜底点页头返回区", async () => {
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

    // 场景 C：确实退不动（如已在根页）时仍触发 stallLimit 停手，不无限循环
    const stuckFrame = makeSnap(["点淘首页"]);
    const stuckMock = makeMockCtx({
      readScreen: async () => stuckFrame,
    });
    const resStuck = await screenMod.backUntil(
      stuckMock.ctx,
      (s) => s.has("签到赢元宝"),
      "测试根页停手",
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

  console.log(`runtime-tests 回归: ${passed}/15 通过, 0 失败`);
}
