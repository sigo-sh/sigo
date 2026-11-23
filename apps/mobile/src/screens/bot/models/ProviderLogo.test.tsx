// 服务商 logo：单色标跟前景色、DeepSeek 用品牌色、Kimi 用官方 webp 且显式走内存缓存；默认是装饰，读屏只在给了名字时读。
import { act } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderLogo } from "./ProviderLogo";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("../../../ui", async () => ({
  // 只取固定色表：整个 ui 入口会拉起 reanimated 等原生模块
  fixedColors: (
    await vi.importActual<typeof import("../../../ui/foundation/fixedColors")>(
      "../../../ui/foundation/fixedColors",
    )
  ).fixedColors,
}));
vi.mock("react-native", () => ({ View: "View" }));
vi.mock("expo-image", () => ({ Image: "Image" }));
vi.mock("react-native-svg", () => ({ default: "Svg", Path: "Path" }));
vi.mock("../../../../assets/provider-kimi.webp", () => ({ default: 7 }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#111111" }),
}));

const roots: ReturnType<typeof createRoot>[] = [];
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
});

function render(element: React.ReactElement) {
  const renderer = createRoot();
  act(() => renderer.render(element));
  roots.push(renderer);
  return renderer.container;
}

describe("ProviderLogo", () => {
  it("单色标跟前景色，标占底块 62.5%", () => {
    const view = render(<ProviderLogo provider="anthropic" size={36} />);
    const [svg] = view.queryAll((node) => node.type === "Svg");
    const [path] = view.queryAll((node) => node.type === "Path");
    expect(svg?.props.width).toBe(23);
    expect(path?.props.fill).toBe("#111111");
  });

  it("DeepSeek 用官方品牌色", () => {
    const view = render(<ProviderLogo provider="deepseek" />);
    const [path] = view.queryAll((node) => node.type === "Path");
    expect(path?.props.fill).toBe("#4D6BFE");
  });

  it("Kimi 用 webp，撑满底块，显式 memory-disk", () => {
    const view = render(<ProviderLogo provider="kimi" size={44} />);
    const [image] = view.queryAll((node) => node.type === "Image");
    expect(image?.props.source).toBe(7);
    expect(image?.props.cachePolicy).toBe("memory-disk");
    expect(image?.props.style).toEqual({ width: 44, height: 44 });
  });

  it("给了名字才进读屏", () => {
    const silent = render(<ProviderLogo provider="glm" />);
    expect(silent.queryAll((node) => node.type === "View")[0]?.props.accessible).toBe(false);
    const named = render(<ProviderLogo provider="glm" accessibilityLabel="GLM" />);
    expect(named.queryAll((node) => node.type === "View")[0]?.props.accessibilityLabel).toBe("GLM");
  });
});
