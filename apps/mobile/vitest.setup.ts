import { vi } from "vitest";

// RN 运行时注入的全局 `__DEV__`（metro bundle 外不存在）。测试按 dev 档跑；要验 release 分支的用例
// 自己 `vi.stubGlobal("__DEV__", false)`。
(globalThis as { __DEV__?: boolean }).__DEV__ = true;

// `@sigla/observability/react-native` 真身会 import `@sentry/react-native`，其 CJS 顶层 require RN 内部模块
// （react-native/Libraries/Promise → promise/setimmediate/es6-extensions，缺扩展名），node ESM 下 import 即炸。
// 三层 ErrorBoundary → reportBoundaryError → platform/observability/sentry.ts 会把它带进几乎所有 UI 测试的导入链，
// 故默认换成空实现；`sentry.test.ts` 要测真 SDK 接线，自己 `vi.unmock` 回真身。
vi.mock("@sigla/observability/react-native", () => ({
  initSentry: () => false,
  reportBoundaryError: () => undefined,
  setSentryUser: () => undefined,
  flushSentry: () => Promise.resolve(true),
}));

// 平台运行时（boot/platformRuntime.ts）模块求值即按构建期 env 定网（ADR-0303）；测试沿用改造前的缺省网 mainnet。
process.env.EXPO_PUBLIC_HL_NETWORK ??= "mainnet";

// test-renderer 1.1 钉的 react-reconciler 0.32（React ≤19.2 dispatcher）没有 `useEffectEvent`；React 19.3 的
// `react` 包导出它但 dispatcher 不认，真 hook（如 funds `useFundsLedgerWatch`）一挂载即崩。生产 RN 渲染器自带，
// 只补测试环境：返回稳定函数，调用时取最近一次提交的回调（与 React 语义等价）。test-renderer 升级后删掉。
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useEffectEvent: <Args extends unknown[], Result>(callback: (...args: Args) => Result) => {
      const latest = actual.useRef(callback);
      actual.useInsertionEffect(() => {
        latest.current = callback;
      });
      return (...args: Args) => latest.current(...args);
    },
  };
});
