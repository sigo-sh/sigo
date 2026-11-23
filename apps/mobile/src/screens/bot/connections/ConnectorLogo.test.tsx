// 连接器标：官方原色、Notion 跟前景色、自加 MCP 是插头、未知 id 用标题首个字素。默认装饰，行标题已经写出名字。
import { act } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConnectorLogo } from "./ConnectorLogo";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("../../../ui", async () => ({
  fixedColors: (
    await vi.importActual<typeof import("../../../ui/foundation/fixedColors")>(
      "../../../ui/foundation/fixedColors",
    )
  ).fixedColors,
}));
vi.mock("react-native", () => ({ View: "View", Text: "Text" }));
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Path: "Path",
  G: "G",
  Circle: "Circle",
  Defs: "Defs",
  LinearGradient: "LinearGradient",
  Stop: "Stop",
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#111111", mutedForeground: "#666666" }),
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

describe("ConnectorLogo", () => {
  it("Gmail 用官方原色，标本身撑满行内尺寸，没有底块", () => {
    const view = render(<ConnectorLogo connectorId="gmail" title="Gmail" />);
    const [plate] = view.queryAll((node) => node.type === "View");
    const [svg] = view.queryAll((node) => node.type === "Svg");
    const fills = view.queryAll((node) => node.type === "Path").map((node) => node.props.fill);
    expect(String(plate?.props.className)).not.toContain("bg-fill-2");
    expect(svg?.props.width).toBe(24);
    expect(fills).toContain("#4285f4");
  });

  it("Notion 跟前景色", () => {
    const view = render(<ConnectorLogo connectorId="notion" title="Notion" />);
    const fills = view.queryAll((node) => node.type === "Path").map((node) => node.props.fill);
    expect(fills).toEqual(["#111111"]);
  });

  it("Hyperliquid 用页眉标，跟前景色，没有蓝底", () => {
    const view = render(<ConnectorLogo connectorId="hl" title="Hyperliquid" />);
    const fills = view.queryAll((node) => node.type === "Path").map((node) => node.props.fill);
    expect(fills).toEqual(["#111111"]);
    expect(fills).not.toContain("#2973FF");
  });

  it("自加 MCP 用插头，不用标题首字", () => {
    const connected = render(<ConnectorLogo connectorId="mcp_docs" title="Docs" />);
    const add = render(<ConnectorLogo kind="custom-mcp" />);
    for (const view of [connected, add]) {
      const paths = view.queryAll((node) => node.type === "Path").map((node) => node.props.d);
      expect(paths).toContain("M12 22v-5");
      expect(view.queryAll((node) => node.props.children === "D")).toHaveLength(0);
    }
  });

  it("未知 connector 用标题的首个字素", () => {
    const view = render(<ConnectorLogo connectorId="acme" title="Éclair" />);
    expect(view.queryAll((node) => node.props.children === "É")).toHaveLength(1);
    expect(view.queryAll((node) => node.type === "Svg")).toHaveLength(0);
  });

  it("默认不进读屏", () => {
    const silent = render(<ConnectorLogo connectorId="gmail" title="Gmail" />);
    expect(silent.queryAll((node) => node.type === "View")[0]?.props.accessible).toBe(false);
    const named = render(
      <ConnectorLogo connectorId="gmail" title="Gmail" accessibilityLabel="Gmail" />,
    );
    expect(named.queryAll((node) => node.type === "View")[0]?.props.accessibilityLabel).toBe(
      "Gmail",
    );
  });
});
