import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AreaCurve } from "./area-curve/AreaCurve.tsx";
import { Blockie } from "./blockie/Blockie.tsx";
import { CopyableAddress } from "./copyable-address/CopyableAddress.tsx";
import { QrCard } from "./qr-card/QrCard.tsx";
import { Sparkline } from "./sparkline/Sparkline.tsx";

const mocks = vi.hoisted(() => ({
  setStringAsync: vi.fn<(value: string) => Promise<boolean>>(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-clipboard", () => ({ setStringAsync: mocks.setStringAsync }));
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Circle: "Circle",
  Defs: "Defs",
  LinearGradient: "LinearGradient",
  Path: "Path",
  Polyline: "Polyline",
  Stop: "Stop",
}));
vi.mock("react-native-qrcode-styled", () => ({ default: "QRCodeStyled" }));
vi.mock("../../platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({ primary: "#ACCENT", text3: "#TEXT3", destructive: "#DANGER" }),
}));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byType(renderer: Root, type: string): TestInstance[] {
  return renderer.container.queryAll((element) => element.type === type);
}

function textOf(node: TestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

beforeEach(() => {
  mocks.setStringAsync.mockReset().mockResolvedValue(true);
});

describe("Blockie", () => {
  it("渲染确定性的镜像方块路径与圆形裁剪", () => {
    const first = render(<Blockie address="t7" size={40} />).container.children[0] as TestInstance;
    const second = render(<Blockie address="t7" size={40} />).container.children[0] as TestInstance;
    const path = (root: TestInstance) =>
      root.queryAll((element) => element.type === "Path")[0]?.props.d as string;
    expect(path(first)).toBe(path(second));
    expect(path(first).length).toBeGreaterThan(0);
    expect(first.props.style).toMatchObject({ width: 40, height: 40, borderRadius: 20 });
  });
});

describe("QrCard", () => {
  const VALUE = "0x7fEA000000000000000000000000000000000001";

  it("原文进码，码点近黑；对读屏隐身", () => {
    const renderer = render(<QrCard value={VALUE} testID="qr" />);
    const code = byType(renderer, "QRCodeStyled")[0];
    expect(code?.props).toMatchObject({ data: VALUE, color: "#0A0C0D", size: 140 });
    const card = renderer.container.queryAll((element) => element.props.testID === "qr")[0];
    expect(card?.props.accessibilityElementsHidden).toBe(true);
  });

  it("size=lg 码面 196；logo 在中心层且不吃触摸", () => {
    const renderer = render(<QrCard value={VALUE} size="lg" logo={<Blockie address="t7" />} />);
    expect(byType(renderer, "QRCodeStyled")[0]?.props.size).toBe(196);
    expect(
      renderer.container.queryAll((element) => element.props.pointerEvents === "none"),
    ).toHaveLength(1);
  });
});

describe("AreaCurve / Sparkline", () => {
  it("量到宽度后渲出渐变面积与折线；空值不渲图", () => {
    const renderer = render(<AreaCurve values={[1, 2, 3]} color="#00ff00" height={50} />);
    const root = renderer.container.children[0] as TestInstance;
    act(() =>
      (root.props.onLayout as (event: unknown) => void)({
        nativeEvent: { layout: { width: 120 } },
      }),
    );
    expect(byType(renderer, "Svg")[0]?.props).toMatchObject({ width: 120, height: 50 });
    expect(byType(renderer, "Polyline")[0]?.props.stroke).toBe("#00ff00");
    expect(String(byType(renderer, "Path")[0]?.props.d)).toContain("L120,50");

    const empty = render(<AreaCurve values={[]} color="#00ff00" />);
    expect(byType(empty, "Svg")).toHaveLength(0);
  });

  it("Sparkline 固定宽高，空值返回 null", () => {
    const renderer = render(<Sparkline values={[1, 2]} color="#f00" width={60} height={20} />);
    expect(byType(renderer, "Svg")[0]?.props).toMatchObject({ width: 60, height: 20 });
    const empty = render(<Sparkline values={[]} color="#f00" width={60} height={20} />);
    expect(empty.container.children).toHaveLength(0);
  });
});

describe("CopyableAddress", () => {
  const LOWER = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed";
  const CHECKSUM = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

  it("显示 checksum 地址；点按复制后原位保留并变成已复制", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<CopyableAddress address={LOWER} testID="addr" />));
    const row = () =>
      renderer.container.queryAll((element) => element.props.testID === "addr")[0] as TestInstance;

    expect(textOf(row())).toBe(CHECKSUM);
    expect(row().props.accessibilityLabel).toBe("复制地址");
    await act(async () => row().props.onPress());
    expect(mocks.setStringAsync).toHaveBeenCalledWith(CHECKSUM);
    expect(textOf(row())).toBe(CHECKSUM);
    expect(row().props.accessibilityLabel).toBe("地址已复制");
    await act(async () => renderer.unmount());
  });

  it("非 EVM 短标识按原文显示，不重复首尾", () => {
    const renderer = render(<CopyableAddress address="t7" testID="addr" />);
    const [row] = renderer.container.queryAll((element) => element.props.testID === "addr");
    expect(textOf(row as TestInstance)).toBe("t7");
  });

  it("写入失败时给出失败读屏名与警示图标", async () => {
    mocks.setStringAsync.mockResolvedValue(false);
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<CopyableAddress address={LOWER} testID="addr" />));
    const row = () =>
      renderer.container.queryAll((element) => element.props.testID === "addr")[0] as TestInstance;
    await act(async () => row().props.onPress());
    expect(row().props.accessibilityLabel).toBe("复制地址失败");
    expect(
      renderer.container.queryAll((element) => element.type === "Ionicons")[0]?.props,
    ).toMatchObject({ name: "alert-circle-outline", color: "#DANGER" });
    await act(async () => renderer.unmount());
  });
});
