// mobile 壳（apps/mobile）的 React Compiler 覆盖：Expo config → Metro production/iOS/Hermes caller
// → 用**实际** `apps/mobile/babel.config.js` 逐文件转换。
import { createRequire } from "node:module";
import path from "node:path";

import { classify, repositoryRoot, resolveRepoFile } from "./classify.mjs";
import { SHARED_WORKSPACE_HOOKS } from "./shared-workspace-hooks.mjs";

const require = createRequire(new URL("../../apps/mobile/package.json", import.meta.url));
// 下面几处 require 都从 **apps/mobile 的 package.json** 起解析：本包刻意不声明被测壳的依赖
// （声明了就是第二份版本真相，反而会与壳漂移）。故 import-x/no-extraneous-dependencies 逐行豁免。
// eslint-disable-next-line import-x/no-extraneous-dependencies -- 解析被测 mobile 壳的 Babel。
const { transformFileSync } = require("@babel/core");
// eslint-disable-next-line import-x/no-extraneous-dependencies -- 解析被测 mobile 壳的 Expo config。
const { getConfig } = require("expo/config");

const root = path.join(repositoryRoot, "apps/mobile");
// app.config.ts 读不到 `EXPO_PUBLIC_HL_NETWORK` 即抛（ADR-0303 §2）；这里只读 experiments，按 dev 包的 testnet 变体求值。
process.env.EXPO_PUBLIC_HL_NETWORK ??= "testnet";

/** 交易页热组件 + 两壳共享的 perps/spot workspace hook。 */
const FILES = [
  { file: "apps/mobile/src/screens/trade/order-form/OrderForm.tsx", scope: "hot-component" },
  { file: "apps/mobile/src/screens/trade/spot/SpotOrderForm.tsx", scope: "hot-component" },
  {
    file: "apps/mobile/src/screens/trade/market-data/order-book/OrderBookPanel.tsx",
    scope: "hot-component",
  },
  { file: "apps/mobile/src/screens/trade/market-data/MarketHeader.tsx", scope: "hot-component" },
  ...SHARED_WORKSPACE_HOOKS,
];

/** NativeWind / Reanimated worklet 两条集成：Compiler 跑过之后它们必须仍然成立。 */
const WORKLET_FILES = [
  "apps/mobile/src/ui/primitives/percent-slider/PercentSlider.tsx",
  "apps/mobile/src/ui/primitives/percent-slider/percentSliderMath.ts",
  "apps/mobile/src/ui/primitives/percent-slider/usePercentSliderInteraction.ts",
];

export function collectMobileCoverage() {
  process.env.LINGUI_CONFIG = path.join(
    root,
    "../../packages/i18n-catalog/lingui.shells.config.ts",
  );
  const compilerEnabled =
    getConfig(root, { skipSDKVersionRequirement: true }).exp.experiments?.reactCompiler === true;
  const caller = {
    name: "metro",
    bundler: "metro",
    platform: "ios",
    engine: "hermes",
    isDev: false,
    isNodeModule: false,
    isServer: false,
    projectRoot: root,
    supportsReactCompiler: compilerEnabled,
    supportsStaticESM: true,
  };
  const transform = (file) =>
    transformFileSync(resolveRepoFile(file), {
      cwd: root,
      configFile: path.join(root, "babel.config.js"),
      babelrc: false,
      caller,
      envName: "production",
    }).code;

  const workletCode = WORKLET_FILES.map(transform);
  return {
    shell: "mobile",
    configResolution:
      "require('expo/config').getConfig(apps/mobile) → Metro production/iOS/Hermes caller → apps/mobile/babel.config.js 逐文件 transformFileSync",
    compiler: {
      enabled: compilerEnabled,
      enablementSource: "apps/mobile 的 Expo config `experiments.reactCompiler`",
      // eslint-disable-next-line import-x/no-extraneous-dependencies -- 读被测壳的版本，见文件头注。
      version: require("babel-plugin-react-compiler/package.json").version,
      target: "19",
    },
    build: {
      /* eslint-disable import-x/no-extraneous-dependencies -- 读被测壳的版本，见文件头注。 */
      expoVersion: require("expo/package.json").version,
      reactVersion: require("react/package.json").version,
      reactNativeVersion: require("react-native/package.json").version,
      /* eslint-enable import-x/no-extraneous-dependencies -- 被测壳版本读取结束。 */
      platform: "ios",
      mode: "production",
      engine: "hermes",
    },
    integrations: {
      nativewind: {
        status: /react-native-css-interop\/jsx-runtime/.test(workletCode[0]) ? "passed" : "failed",
        runtime: "react-native-css-interop/jsx-runtime",
      },
      reanimatedWorklets: {
        status: workletCode.every((code) => /_worklet_\d+/.test(code)) ? "passed" : "failed",
        transformedWorklets: workletCode.every((code) => /_worklet_\d+/.test(code)),
        files: WORKLET_FILES,
      },
    },
    omitted: [
      {
        scope: "node_modules",
        reason: "Expo SDK 58 按 Metro isNodeModule 明确排除第三方依赖，只编译 application code",
      },
      {
        scope: "react-free domain/application functions",
        reason: "非 React component/hook，不是 React Compiler 优化目标",
      },
      {
        scope: "worklet callbacks",
        reason: "由 react-native-worklets/plugin 序列化到 UI runtime；其宿主 React 组件仍已编译",
      },
    ],
    files: FILES.map(({ file, scope }) => ({
      shell: "mobile",
      file,
      scope,
      ...classify(transform(file)),
    })),
  };
}
