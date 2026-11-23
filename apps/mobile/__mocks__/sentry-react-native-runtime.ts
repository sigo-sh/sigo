// `@sentry/react-native` 接线测试的 RN 运行时替身（SIG-57）。
//
// SDK 是 CJS，顶层 `require('react-native')` 与 `require('react-native/Libraries/*')`——这些 `require` 走 node 原生
// 解析、绕过 vitest 的 `vi.mock` / alias，而真身是 Flow 源码，node 下解析即炸。故在 import SDK 之前把替身塞进
// node 的 require 缓存。`enableNative: false` 下 SDK 只用到 Platform / AppState 这类外壳，其余给空替身。
// 经 vite 加载的模块（本壳源码）里的 `react-native` 另由测试里的 `vi.mock` 接 `reactNativeStub`。
// 只在接线测试里用，别 import 进别的测试（缓存是进程级的）。
import { createRequire } from "node:module";

const nodeRequire = createRequire(import.meta.url);

function stub(specifier: string, exports: unknown): void {
  const filename = nodeRequire.resolve(specifier);
  nodeRequire.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports,
    children: [],
    paths: [],
  } as unknown as NodeModule;
}

const noop = (): void => undefined;

const baseStub: Record<string, unknown> = {
  Platform: {
    OS: "ios",
    Version: "18.0",
    constants: { reactNativeVersion: { major: 0, minor: 88, patch: 0 } },
    select: (spec: Record<string, unknown>) => spec["ios"] ?? spec["default"],
  },
  NativeModules: {},
  TurboModuleRegistry: { get: () => null, getEnforcing: () => ({}) },
  AppState: { addEventListener: () => ({ remove: noop }), currentState: "active" },
  Dimensions: { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }) },
  PixelRatio: { get: () => 3 },
  LogBox: { ignoreLogs: noop },
  I18nManager: { isRTL: false },
  AppRegistry: { registerComponent: noop, runApplication: noop, setWrapperComponentProvider: noop },
  Text: "Text",
  View: "View",
  requireNativeComponent: () => () => null,
};

/** 任意属性 / 调用都返回自身的空替身（SDK 顶层会碰 UIManager / requireNativeComponent 等一长串 RN 导出）。 */
const deepNoop: unknown = new Proxy(function deepNoop() {}, {
  get: (_target, key) =>
    key === Symbol.toPrimitive ? () => "" : key === "then" ? undefined : deepNoop,
  apply: () => deepNoop,
  construct: () => ({}),
});

export const reactNativeStub = new Proxy(baseStub, {
  has: () => true,
  get: (target, key) =>
    key in target ? target[key as string] : key === "then" ? undefined : deepNoop,
});
stub("react-native", reactNativeStub);
stub("react-native/Libraries/Promise", Promise);
stub("react-native/Libraries/Utilities/PolyfillFunctions", { polyfillGlobal: noop });
stub("react-native/Libraries/Core/Devtools/getDevServer", () => ({ url: "" }));
stub("react-native/Libraries/Core/Devtools/parseErrorStack", () => []);
stub("react-native/Libraries/Core/Devtools/symbolicateStackTrace", () =>
  Promise.resolve({ stack: [] }),
);
stub("react-native/Libraries/NativeComponent/NativeComponentRegistry", {
  get: () => () => null,
});
