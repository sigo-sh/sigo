import { vi } from "vitest";

(globalThis as { __DEV__?: boolean }).__DEV__ = true;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// test-renderer 1.1 的 reconciler 还不认 React 19.3 的 useEffectEvent；按 React 语义补成
// 「调用时取最近一次提交的回调」，只影响测试环境。
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useEffectEvent: <Args extends unknown[], Result>(
      callback: (...args: Args) => Result,
    ) => {
      const latest = actual.useRef(callback);
      actual.useInsertionEffect(() => {
        latest.current = callback;
      });
      return (...args: Args) => latest.current(...args);
    },
  };
});
