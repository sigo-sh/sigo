import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Row } from "./Row";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View", Pressable: "Pressable" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#TEXT3", mutedForeground: "#MUTED" }),
}));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byTestId(renderer: Root, testID: string): TestInstance {
  const matches = renderer.container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function classOf(node: TestInstance): string {
  return String(node.props.className);
}

function rootOf(renderer: Root): TestInstance {
  return renderer.container.children[0] as TestInstance;
}

describe("Row", () => {
  it("左标签右数值；testID 落在数值节点上", () => {
    const renderer = render(<Row label="Price" value="$12,345.67" testID="row-price" />);
    const texts = renderer.container
      .queryAll((element) => element.type === "Text")
      .map((element) => element.children.join(""));
    expect(texts[0]).toBe("Price");
    expect(byTestId(renderer, "row-price").children.join("")).toBe("$12,345.67");
  });

  it("mono 默认开：数值用 JetBrains Mono；mono={false} 换比例字体 + tabular-nums", () => {
    const mono = render(<Row label="Price" value="1" testID="v" />);
    expect(classOf(byTestId(mono, "v"))).toContain("font-mono-semibold");
    const sans = render(<Row label="Price" value="1" mono={false} testID="v" />);
    expect(classOf(byTestId(sans, "v"))).toContain("font-semibold");
    expect(classOf(byTestId(sans, "v"))).toContain("tabular-nums");
  });

  it.each([
    ["long", "text-long"],
    ["short", "text-short"],
    ["warning", "text-warning"],
    ["neutral", "text-text-3"],
  ] as const)("tone=%s 给数值着 %s", (tone, expected) => {
    const renderer = render(<Row label="PnL" value="+1" tone={tone} testID="v" />);
    expect(classOf(byTestId(renderer, "v"))).toContain(expected);
  });

  it("不传 tone ⇒ 前景色", () => {
    const renderer = render(<Row label="PnL" value="1" testID="v" />);
    expect(classOf(byTestId(renderer, "v"))).toContain("text-foreground");
  });

  it.each([
    ["xs", "text-label"],
    ["sm", "text-body"],
    ["md", "text-body"],
    ["lg", "text-body"],
  ] as const)("size=%s 的数值字号是阶梯档 %s", (size, expected) => {
    const renderer = render(<Row size={size} label="Fee" value="1" testID="v" />);
    expect(classOf(byTestId(renderer, "v"))).toContain(expected);
  });

  it("xs 档数值单行截断（列表卡片里的紧凑键值）", () => {
    const renderer = render(<Row size="xs" label="Order ID" value="123" testID="v" />);
    expect(byTestId(renderer, "v").props.numberOfLines).toBe(1);
  });

  it("sub 跟在数值后、可单独打锚点", () => {
    const renderer = render(
      <Row label="Size" value="0.25" sub="BTC" testID="v" subTestID="v-sub" />,
    );
    expect(byTestId(renderer, "v-sub").children.join("")).toContain("BTC");
  });

  it("divider ⇒ 行带 hair 顶边；默认没有", () => {
    expect(classOf(rootOf(render(<Row label="A" value="1" divider />)))).toContain("border-t");
    expect(classOf(rootOf(render(<Row label="A" value="1" />)))).not.toContain("border-t");
  });

  it("chevron ⇒ 数值后渲染右箭头", () => {
    const renderer = render(<Row label="Language" value="English" chevron />);
    const icons = renderer.container.queryAll((element) => element.type === "Ionicons");
    expect(icons).toHaveLength(1);
    expect(icons[0]?.props.name).toBe("chevron-forward");
  });

  it("trailing 槽渲染在数值之后、箭头之前（读中骨架 / 复制钮）", () => {
    const renderer = render(
      <Row label="Volume" trailing={createElement("View", { testID: "skeleton" })} chevron />,
    );
    const nodes = renderer.container.queryAll(
      (element) => element.props.testID === "skeleton" || element.type === "Ionicons",
    );
    expect(nodes.map((node) => node.type)).toEqual(["View", "Ionicons"]);
  });

  it("无数值的纯跳转行：只有标签 + 右箭头", () => {
    const renderer = render(<Row label="Fees" chevron onPress={() => undefined} />);
    expect(renderer.container.queryAll((element) => element.type === "Ionicons")).toHaveLength(1);
  });

  it("onPress ⇒ 整行是按钮：testID 落根、数值派生 -value，点按回调", () => {
    const onPress = vi.fn();
    const renderer = render(
      <Row label="Account mode" value="Unified" chevron onPress={onPress} testID="mode" />,
    );
    const root = byTestId(renderer, "mode");
    expect(root.type).toBe("Pressable");
    expect(root.props.accessibilityRole).toBe("button");
    expect(root.props.accessibilityLabel).toBeUndefined();
    expect(byTestId(renderer, "mode-value").children.join("")).toBe("Unified");
    act(() => (root.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("整行按钮可给独立读屏名（动作 ≠ 行文字）", () => {
    const renderer = render(
      <Row
        label="Vault address"
        value="0x12…cdef"
        onPress={() => undefined}
        accessibilityLabel="Copy vault address"
        testID="copy"
      />,
    );
    expect(byTestId(renderer, "copy").props.accessibilityLabel).toBe("Copy vault address");
  });

  it("onLabelPress ⇒ 只有标签可点，带 a11y hint；数值仍是 testID 本体", () => {
    const onLabelPress = vi.fn();
    const renderer = render(
      <Row
        label="Fees"
        value="$0.42"
        infoHint="Show fee details"
        onLabelPress={onLabelPress}
        testID="fee"
      />,
    );
    const trigger = renderer.container.queryAll((element) => element.type === "Pressable")[0];
    expect(trigger?.props.accessibilityRole).toBe("button");
    expect(trigger?.props.accessibilityLabel).toBe("Fees");
    expect(trigger?.props.accessibilityHint).toBe("Show fee details");
    expect(
      trigger?.queryAll((element) => element.type === "Ionicons").map((icon) => icon.props.name),
    ).toEqual(["information-circle-outline"]);
    expect(trigger?.queryAll((element) => element.type === "Ionicons")[0]?.props.color).toBe(
      "#MUTED",
    );
    act(() => (trigger?.props.onPress as () => void)());
    expect(onLabelPress).toHaveBeenCalledTimes(1);
    expect(byTestId(renderer, "fee").children.join("")).toBe("$0.42");
  });

  it("tone=info 走 text-info", () => {
    const renderer = render(<Row label="Margin" value="Cross" tone="info" testID="mode" />);
    expect(classOf(byTestId(renderer, "mode"))).toContain("text-info");
  });

  it("数值节点可带独立读屏名（色不是唯一信道时补念语义）", () => {
    const renderer = render(
      <Row label="Margin ratio" value="82%" valueAccessibilityLabel="82%, High risk" testID="v" />,
    );
    expect(byTestId(renderer, "v").props.accessibilityLabel).toBe("82%, High risk");
  });

  it("标签可以是节点（<Trans> 插值）", () => {
    const renderer = render(<Row label={createElement("Text", null, "Total BTC")} value="1" />);
    const texts = renderer.container
      .queryAll((element) => element.type === "Text")
      .map((element) => element.children.join(""));
    expect(texts).toContain("Total BTC");
  });
});
