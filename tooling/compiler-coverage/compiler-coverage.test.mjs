import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { ROLLDOWN_BABEL_REPLICATED_RANGE } from "./web-shell.mjs";

// 一次两壳全量 Babel 扫描 ~6s，四个用例共用同一份报告（每个用例各跑一次 = 四倍）。
let coverage;
function runCoverage() {
  if (coverage) return coverage;
  const outputDirectory = mkdtempSync(path.join(tmpdir(), "sigla-compiler-coverage-"));
  try {
    const output = path.join(outputDirectory, "coverage.json");
    execFileSync(process.execPath, [
      new URL("./compiler-coverage.mjs", import.meta.url).pathname,
      output,
    ]);
    coverage = JSON.parse(readFileSync(output, "utf8"));
  } finally {
    rmSync(outputDirectory, { force: true, recursive: true });
  }
  return coverage;
}

const filesOf = (report, shell) =>
  report.files
    .filter((file) => file.shell === shell)
    .map((file) => file.file)
    .sort();

const SHARED_WORKSPACE_HOOKS = [
  "contexts/perps/src/headless/hooks/market-data/usePerpsOrderBook.ts",
  "contexts/perps/src/headless/hooks/order/useOrderTicket.ts",
  "contexts/spot/src/headless/hooks/market-data/useSpotOrderBook.ts",
  "contexts/spot/src/headless/hooks/order/useSpotOrderTicket.ts",
];

test("mobile 发布配置编译热组件与 workspace hooks，并保留 NativeWind/worklet 转换", () => {
  const report = runCoverage();
  const mobile = report.shells.mobile;

  assert.equal(mobile.compiler.enabled, true);
  assert.match(mobile.compiler.version, /^1\./);
  assert.match(mobile.build.expoVersion, /^58\./);
  assert.equal(mobile.build.platform, "ios");
  assert.equal(mobile.build.mode, "production");
  assert.equal(mobile.build.engine, "hermes");

  assert.deepEqual(filesOf(report, "mobile"), [
    "apps/mobile/src/screens/trade/market-data/MarketHeader.tsx",
    "apps/mobile/src/screens/trade/market-data/order-book/OrderBookPanel.tsx",
    "apps/mobile/src/screens/trade/order-form/OrderForm.tsx",
    "apps/mobile/src/screens/trade/spot/SpotOrderForm.tsx",
    ...SHARED_WORKSPACE_HOOKS,
  ]);
  assert.deepEqual(mobile.integrations, {
    nativewind: { status: "passed", runtime: "react-native-css-interop/jsx-runtime" },
    reanimatedWorklets: {
      status: "passed",
      transformedWorklets: true,
      files: [
        "apps/mobile/src/ui/primitives/percent-slider/PercentSlider.tsx",
        "apps/mobile/src/ui/primitives/percent-slider/percentSliderMath.ts",
        "apps/mobile/src/ui/primitives/percent-slider/usePercentSliderInteraction.ts",
      ],
    },
  });
});

test("web 壳的 vite babel pass 编译交易页热组件与 workspace hooks", () => {
  const report = runCoverage();
  const web = report.shells.web;

  // D6 守门：那份选项必须喂给 @rolldown/plugin-babel 并真的进 vite 的 plugins，
  // 不能回流到会静默丢弃它的 viteReact()。
  assert.deepEqual(web.compiler.viteWiring, {
    feedsRolldownBabel: true,
    registersBabelPass: true,
    leaksToViteReact: false,
    enabled: true,
  });
  assert.equal(web.compiler.enabled, true);
  assert.match(web.compiler.version, /^1\./);
  assert.equal(web.compiler.target, "19");
  assert.equal(web.build.environment, "client");
  assert.equal(web.build.mode, "production");

  assert.deepEqual(filesOf(report, "web"), [
    "apps/web/src/pages/trade/market-data/MarketHeaderView.tsx",
    "apps/web/src/pages/trade/market-data/OrderBookView.tsx",
    "apps/web/src/pages/trade/order-form/PerpsOrderForm.tsx",
    "apps/web/src/pages/trade/spot/SpotOrderForm.tsx",
    ...SHARED_WORKSPACE_HOOKS,
  ]);
  // `.ts` 的 workspace hook 落不落进 babel pass 的 include/exclude 是独立事实，必须逐个断言。
  const webFiles = report.files.filter((file) => file.shell === "web");
  assert.ok(webFiles.every((file) => file.inBabelPass));
  assert.ok(webFiles.every((file) => file.compilerApplies));
});

test("复刻的 @rolldown/plugin-babel 内部实现钉在已核对过的版本区间", () => {
  const report = runCoverage();
  // include/exclude 与 transform hook 固定项是**抄**插件内部的，跨版本会悄悄过期。
  // apps/web 声明的范围一旦漂出核对过的区间，这条先红，逼人重读它的 dist。
  assert.equal(report.shells.web.build.rolldownPluginBabel, ROLLDOWN_BABEL_REPLICATED_RANGE);
  // 同理：选项本体不得自带 include/exclude，否则复刻的那对默认值就不是真实判据了。
  assert.equal(report.shells.web.build.optionsOverrideFilters, false);
});

test("两壳每个受测文件都真的被 Compiler 编译过", () => {
  const report = runCoverage();
  assert.equal(report.files.length, 16);
  assert.ok(report.files.every((file) => file.compilation === "compiled"));
  assert.ok(report.files.every((file) => file.memoCacheCalls > 0));
});
