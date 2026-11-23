import { act, cloneElement, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PullRefreshControl } from "./PullRefreshControl";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ RefreshControl: "RefreshControl" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ mutedForeground: "#aaa", card: "#111" }),
}));

const hapticMocks = vi.hoisted(() => ({ hapticImpact: vi.fn() }));

vi.mock("../../../platform/haptics/haptics", () => hapticMocks);

function renderControl(onRefresh: () => void) {
  const renderer = createRoot();
  act(() => renderer.render(<PullRefreshControl refreshing={false} onRefresh={onRefresh} />));
  const [control] = renderer.container.queryAll((element) => element.type === "RefreshControl");
  if (control === undefined) throw new Error("RefreshControl not rendered");
  return { renderer, control };
}

describe("PullRefreshControl 触觉（SIGLA-641）", () => {
  it("触发刷新那一刻震一次 Light impact，且不挡住 onRefresh", async () => {
    hapticMocks.hapticImpact.mockClear();
    const onRefresh = vi.fn();
    const { renderer, control } = renderControl(onRefresh);

    await act(async () => control.props.onRefresh());

    expect(hapticMocks.hapticImpact).toHaveBeenCalledOnce();
    expect(onRefresh).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("刷新**结束**不震——收尾是被动完成，不是用户动作的结果（白名单铁律 1）", async () => {
    hapticMocks.hapticImpact.mockClear();
    const renderer = createRoot();
    act(() => renderer.render(<PullRefreshControl refreshing={true} onRefresh={vi.fn()} />));
    // refreshing: true → false 是 query 状态回落，组件只重渲染、不发任何触觉。
    await act(async () =>
      renderer.render(<PullRefreshControl refreshing={false} onRefresh={vi.fn()} />),
    );

    expect(hapticMocks.hapticImpact).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

describe("PullRefreshControl 透传 Android 的包裹形状（SIGLA-946）", () => {
  it("ScrollView 在 Android 上 cloneElement 塞进来的 style 与 children（内层滚动器）原样落到 RefreshControl", async () => {
    // 照抄 RN ScrollView 的 Android 分支：refreshControl 被 clone 成外壳，真正的滚动器是它的 children。
    // 丢了 children ⇒ 滚动器根本不挂载 ⇒ FlashList 的 layoutManager 永不建（吸顶首个 effect 即抛）。
    const style = { flex: 1 };
    const control = <PullRefreshControl refreshing={false} onRefresh={vi.fn()} />;
    const renderer = createRoot();
    act(() => renderer.render(cloneElement(control, { style }, createElement("ScrollerStub"))));

    const [host] = renderer.container.queryAll((element) => element.type === "RefreshControl");
    expect(host?.props.style).toBe(style);
    expect(renderer.container.queryAll((element) => element.type === "ScrollerStub")).toHaveLength(
      1,
    );
    await act(async () => renderer.unmount());
  });
});
