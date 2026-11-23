import { act, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { QrCard } from "./QrCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("react-native-qrcode-styled", () => ({ default: "QRCodeStyled" }));

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  const code = renderer.container.queryAll((element) => element.type === "QRCodeStyled");
  expect(code).toHaveLength(1);
  return { renderer, code: code[0] as TestInstance };
}

const ADDRESS = "0x7fEA000000000000000000000000000000000001";

describe("QrCard", () => {
  it("把 value 原文编进码里，码点恒为近黑（不跟主题）", () => {
    const { code } = render(<QrCard value={ADDRESS} />);
    expect(code.props.data).toBe(ADDRESS);
    expect(code.props.color).toBe("#0A0C0D");
  });

  it("尺寸枚举：md 码面 140（默认）· lg 码面 196", () => {
    expect(render(<QrCard value={ADDRESS} />).code.props.size).toBe(140);
    expect(render(<QrCard value={ADDRESS} size="lg" />).code.props.size).toBe(196);
  });

  it("对读屏隐身（地址由旁边的可框选文本念），透传 testID", () => {
    const { renderer } = render(<QrCard value={ADDRESS} testID="qr" />);
    const [card] = renderer.container.queryAll((element) => element.props.testID === "qr");
    expect(card?.props.accessibilityElementsHidden).toBe(true);
    expect(card?.props.importantForAccessibility).toBe("no-hide-descendants");
  });

  it("logo 渲染在码面中心且不吃触摸；不传则无中心层", () => {
    const withLogo = render(
      <QrCard value={ADDRESS} logo={<Text testID="logo">B</Text>} />,
    ).renderer;
    const [logo] = withLogo.container.queryAll((element) => element.props.testID === "logo");
    expect(logo).toBeDefined();
    const overlay = withLogo.container.queryAll(
      (element) => element.type === "View" && element.props.pointerEvents === "none",
    );
    expect(overlay).toHaveLength(1);

    const plain = render(<QrCard value={ADDRESS} />).renderer;
    expect(
      plain.container.queryAll((element) => element.props.pointerEvents === "none"),
    ).toHaveLength(0);
  });
});
