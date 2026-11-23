// 根边界（SIGLA-713 三层之①）：expo-router 的 `ErrorBoundary` 路由段导出契约。刻意不依赖任何
// App 内 provider（Lingui/Theme/Query）——这层兜的正是「RootLayout 本体渲染期抛出」，此时那些
// context 可能还没挂上。本文件断言：无 provider 也能渲染、回退 UI 出现、onError 上报一次、
// retry 触发 expo-router 传入的 retry。「兄弟子树仍在」在根层没有意义（根就是树顶，见 ticket
// AC 的三层通用断言在这层退化成「不需要 provider 也能兜底渲染」）。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RootErrorFallback } from "./RootErrorFallback";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const reportSpy = vi.hoisted(() => vi.fn());
vi.mock("../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../ui/primitives/button/Button")),
}));
vi.mock("./reportBoundaryError", () => ({ reportBoundaryError: () => reportSpy }));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));

describe("RootErrorFallback", () => {
  beforeEach(() => reportSpy.mockClear());

  it("无 provider 依赖也能渲染回退 UI，onError 上报一次", async () => {
    const retry = vi.fn().mockResolvedValue(undefined);
    const error = new Error("root boom");
    const renderer = createRoot();

    await act(async () => renderer.render(createElement(RootErrorFallback, { error, retry })));

    expect(renderer.container.queryAll((n) => n.type === "Text").length).toBeGreaterThan(0);
    expect(reportSpy).toHaveBeenCalledOnce();
    expect(reportSpy.mock.calls[0]![0]).toBe(error);
    expect(reportSpy.mock.calls[0]![1]).toEqual({ componentStack: null });

    await act(async () => renderer.unmount());
  });

  it("Retry 按钮调用 expo-router 传入的 retry", async () => {
    const retry = vi.fn().mockResolvedValue(undefined);
    const renderer = createRoot();

    await act(async () =>
      renderer.render(createElement(RootErrorFallback, { error: new Error("boom"), retry })),
    );

    const pressable = renderer.container.queryAll((n) => n.type === "Pressable")[0]!;
    await act(async () => (pressable.props as { onPress: () => void }).onPress());

    expect(retry).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
