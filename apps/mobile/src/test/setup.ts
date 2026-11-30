import { vi } from "vitest";

(globalThis as { __DEV__?: boolean }).__DEV__ = true;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 图标宿主在测试里只当占位节点；真实 @expo/vector-icons 会 import 未 mock 的 RN 模块。
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));

// NativeTabs 的真实容器依赖原生 screens；组件单测只保留公开边界，视觉与导航由模拟器验收。
vi.mock("expo-router", () => ({ ExpoRoot: "ExpoRoot" }));
vi.mock("../ui/patterns/home-tab-bar/route-context.js", () => ({ homeTabRoutes: vi.fn() }));

// test-renderer 1.1 的 reconciler 还不认 React 19.3 的 useEffectEvent；按 React 语义补成
// 「调用时取最近一次提交的回调」，只影响测试环境。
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
