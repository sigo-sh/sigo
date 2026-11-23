import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { GlassBackdrop } from "./GlassBackdrop";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ StyleSheet: { absoluteFill: { position: "absolute" } } }));
vi.mock("@expo/ui/swift-ui", () => ({ Host: "Host", Rectangle: "Rectangle" }));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({
  foregroundStyle: (style: string) => ({ foregroundStyle: style }),
  glassEffect: (params: unknown) => ({ glassEffect: params }),
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));

function render(shape: Parameters<typeof GlassBackdrop>[0]["shape"]) {
  const renderer = createRoot();
  act(() => renderer.render(<GlassBackdrop shape={shape} />));
  const find = (type: string): TestInstance => {
    const matches = renderer.container.queryAll((element) => element.type === type);
    expect(matches).toHaveLength(1);
    return matches[0] as TestInstance;
  };
  return {
    host: find("Host"),
    rect: find("Rectangle"),
    unmount: () => act(() => renderer.unmount()),
  };
}

describe("GlassBackdrop", () => {
  it("铺满父容器、不吃触摸，按当前主题取玻璃明暗", () => {
    const { host, unmount } = render("capsule");
    expect(host.props.pointerEvents).toBe("none");
    expect(host.props.style).toEqual({ position: "absolute" });
    expect(host.props.colorScheme).toBe("dark");
    unmount();
  });

  it("透明内容 + regular 玻璃，形状随调用方", () => {
    const circle = render("circle");
    expect(circle.rect.props.modifiers).toEqual([
      { foregroundStyle: "clear" },
      { glassEffect: { glass: { variant: "regular" }, shape: "circle" } },
    ]);
    circle.unmount();
    const rounded = render({ cornerRadius: 38 });
    expect(rounded.rect.props.modifiers[1]).toEqual({
      glassEffect: { glass: { variant: "regular" }, shape: "roundedRectangle", cornerRadius: 38 },
    });
    rounded.unmount();
  });
});
