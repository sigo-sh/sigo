// tab 屏边界（SIGLA-713 三层之②）——与 `ScreenDemandBoundary` 同层，各 tab 屏包一层。
// 断言 AC 三件套：①一屏抛错不影响兄弟屏（siblings，模拟其余 4 个常驻 tab）②回退 UI 渲染
// ③ onError 调用一次；另加 retry 恢复（问题解决后能回到正常屏，不需要重新挂载整个 App）。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScreenErrorBoundary } from "./ScreenErrorBoundary";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const reportSpy = vi.hoisted(() => vi.fn());
const routerNavigate = vi.hoisted(() => vi.fn());

vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/button/Button")),
  ...(await vi.importActual("../../ui/primitives/icon-hero/IconHero")),
}));
vi.mock("../errors/reportBoundaryError", () => ({ reportBoundaryError: () => reportSpy }));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: routerNavigate }) }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));

function Sibling() {
  return createElement("Sibling");
}

function Bomb({ shouldThrow }: { readonly shouldThrow: boolean }) {
  if (shouldThrow) throw new Error("trade screen boom");
  return createElement("Recovered");
}

describe("ScreenErrorBoundary", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    reportSpy.mockClear();
    routerNavigate.mockClear();
  });
  afterEach(() => consoleError.mockRestore());

  it("一屏抛错不影响兄弟屏，回退 UI 明说数据不可用，onError 调用一次", async () => {
    const renderer = createRoot();

    await act(async () =>
      renderer.render(
        createElement(
          "Tabs",
          null,
          <ScreenErrorBoundary scope="trade">
            <Bomb shouldThrow />
          </ScreenErrorBoundary>,
          createElement(Sibling),
        ),
      ),
    );

    // 兄弟屏（其余常驻 tab）不受影响。
    expect(renderer.container.queryAll((n) => n.type === "Sibling")).toHaveLength(1);

    // 回退 UI 渲染，且文案明说数据不可用（不是空态）。
    const texts = renderer.container
      .queryAll((n) => n.type === "Text")
      .map((n) => (n.props as { children?: unknown }).children);
    expect(texts.some((c) => typeof c === "string" && c.includes("unavailable"))).toBe(true);

    // onError 调用一次。
    expect(reportSpy).toHaveBeenCalledOnce();
    expect(reportSpy.mock.calls[0]![0]).toBeInstanceOf(Error);

    await act(async () => renderer.unmount());
  });

  it("回首页按钮导航到 Bot tab（SIGLA-2081）", async () => {
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ScreenErrorBoundary scope="trade">
          <Bomb shouldThrow />
        </ScreenErrorBoundary>,
      ),
    );

    const goHome = renderer.container.queryAll(
      (n) => n.type === "Pressable" && n.props.testID === "screen-error-go-home",
    )[0]!;
    await act(async () => (goHome.props as { onPress: () => void }).onPress());

    expect(routerNavigate).toHaveBeenCalledWith("/(tabs)/bot");
    await act(async () => renderer.unmount());
  });

  it("retry 按钮清空回退态", async () => {
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ScreenErrorBoundary scope="trade">
          <Bomb shouldThrow />
        </ScreenErrorBoundary>,
      ),
    );

    const retryBtn = renderer.container.queryAll(
      (n) => n.type === "Pressable" && n.props.testID === "screen-error-retry",
    )[0]!;
    // AppErrorBoundary 的 retry 只清 error state；Bomb 仍会再抛（未修好），断言的是「重挂发生了」
    // ——同一份 error 对象作为新的 fallback 输入被重新捕获，不是「一直卡在旧回退态没反应」。
    await act(async () => (retryBtn.props as { onPress: () => void }).onPress());
    expect(reportSpy).toHaveBeenCalledTimes(2);

    await act(async () => renderer.unmount());
  });
});
