/**
 * classifyTask 离线回归测试。
 * 用法：在 scripts/diantao-yuanbao-suite 目录运行 `node tests/run-classify-tests.mjs`，
 *       或在仓库根 `npm test`。
 *
 * 不依赖测试框架：esbuild 编译 words.ts → 动态 import → 逐条断言 CLASSIFY_CASES。
 * 这样真机 OCR 样本固化为可执行用例，改词表/分类器后一条命令验证不回退。
 */
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { CLASSIFY_CASES } from "./classify-cases.mjs";
import { SLEEP_CASES } from "./sleep-cases.mjs";
import { RIGHTS_CASES } from "./rights-cases.mjs";

// 基于测试文件自身位置定位源码，不依赖运行时的 cwd（npm 从仓库根跑、手动从 suite 跑都可）。
const suiteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const result = await build({
  entryPoints: [resolve(suiteDir, "src/features/sign-in/words.ts")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
});
const code = Buffer.from(result.outputFiles[0].text).toString("base64");
const words = await import(`data:text/javascript;base64,${code}`);
const { classifyTask } = words;

let passed = 0;
const failures = [];
for (const c of CLASSIFY_CASES) {
  const got = classifyTask(c.title);
  if (got.kind === c.kind) {
    passed += 1;
  } else {
    failures.push({ title: c.title, expected: c.kind, got: got.kind, why: c.why });
  }
}

const total = CLASSIFY_CASES.length;
for (const f of failures) {
  console.error(`FAIL  "${f.title}"  期望=${f.expected} 实际=${f.got}  (${f.why})`);
}
console.log(`\nclassifyTask 回归: ${passed}/${total} 通过, ${failures.length} 失败`);

// parseSleepTasks 回归：气泡节点逐帧抖动时仍能识别已知任务、不误认商品文案。
const sleepBuild = await build({
  entryPoints: [resolve(suiteDir, "src/features/sleep/cards.ts")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  external: ["@pilot/script-sdk"],
});
const sleepCode = Buffer.from(sleepBuild.outputFiles[0].text).toString("base64");
const { parseSleepTasks } = await import(`data:text/javascript;base64,${sleepCode}`);

let sleepPassed = 0;
const sleepFailures = [];
for (const c of SLEEP_CASES) {
  const snap = { width: 1080, height: 2348, nodes: c.nodes };
  const got = parseSleepTasks(snap)
    .map((t) => ({ title: t.title, kind: t.kind }))
    .sort((a, b) => a.title.localeCompare(b.title));
  const want = [...c.expect].sort((a, b) => a.title.localeCompare(b.title));
  if (JSON.stringify(got) === JSON.stringify(want)) {
    sleepPassed += 1;
  } else {
    sleepFailures.push({ name: c.name, expected: want, got });
  }
}
for (const f of sleepFailures) {
  console.error(`FAIL  ${f.name}  期望=${JSON.stringify(f.expected)} 实际=${JSON.stringify(f.got)}`);
}
console.log(`parseSleepTasks 回归: ${sleepPassed}/${SLEEP_CASES.length} 通过, ${sleepFailures.length} 失败`);

// parseRightsTasks 回归：快速领 tab 任务卡，进度角标粘在标题前仍能识别。
const rightsBuild = await build({
  entryPoints: [resolve(suiteDir, "src/features/rights/cards.ts")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  external: ["@pilot/script-sdk"],
});
const rightsCode = Buffer.from(rightsBuild.outputFiles[0].text).toString("base64");
const { parseRightsTasks } = await import(`data:text/javascript;base64,${rightsCode}`);

let rightsPassed = 0;
const rightsFailures = [];
for (const c of RIGHTS_CASES) {
  const snap = { width: c.width ?? 1080, height: c.height ?? 2348, nodes: c.nodes };
  const got = parseRightsTasks(snap).map((t) => ({ kind: t.kind, title: t.title }));
  const ok =
    got.length === c.expect.length &&
    c.expect.every((e) => got.some((t) => t.kind === e.kind && t.title.includes(e.has)));
  if (ok) {
    rightsPassed += 1;
  } else {
    rightsFailures.push({ name: c.name, expected: c.expect, got });
  }
}
for (const f of rightsFailures) {
  console.error(`FAIL  ${f.name}  期望=${JSON.stringify(f.expected)} 实际=${JSON.stringify(f.got)}`);
}
console.log(`parseRightsTasks 回归: ${rightsPassed}/${RIGHTS_CASES.length} 通过, ${rightsFailures.length} 失败`);

if (failures.length > 0 || sleepFailures.length > 0 || rightsFailures.length > 0) process.exit(1);

const { runRuntimeTests } = await import("./runtime-tests.mjs");
await runRuntimeTests(suiteDir);
