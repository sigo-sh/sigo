// 聊天资产卡 `ChatAssetCard`：可点时按钮 + chevron，不可点时纯展示；值串原样、tone 着色。
import { act, type ReactElement } from "react";
import { View } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { ChatAssetCard } from "./ChatAssetCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../coin/Coin", () => ({ Coin: "Coin" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => new Proxy({}, { get: () => "#000000" }),
}));

async function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(node));
  return renderer;
}

function texts(container: TestInstance): string[] {
  return container.queryAll((n) => n.type === "Text").map((n) => n.children.join(""));
}

describe("ChatAssetCard", () => {
  it("可点：按钮语义 + chevron，回调接通；值串原样显示", async () => {
    const onPress = vi.fn();
    const renderer = await render(
      <ChatAssetCard
        testID="card"
        sym="HYPE"
        title="HYPE · Long"
        subtitle="Size 0.15"
        value={{ text: "-1.94 USD (-130.5%)", tone: "short" }}
        onPress={onPress}
        accessibilityHint="Opens in Sigla"
      />,
    );
    const card = renderer.container.queryAll((n) => n.props.testID === "card")[0];
    expect(card?.type).toBe("Pressable");
    expect(card?.props.accessibilityHint).toBe("Opens in Sigla");
    expect(texts(renderer.container)).toEqual(["HYPE · Long", "Size 0.15", "-1.94 USD (-130.5%)"]);
    expect(renderer.container.queryAll((n) => n.type === "Ionicons")).toHaveLength(1);
    act(() => (card?.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("不可点：纯展示、无 chevron；没有值就不占位", async () => {
    const renderer = await render(
      <ChatAssetCard testID="card" sym="ETH" title="ETH · Buy · Limit" subtitle="0.5 @ 2,300" />,
    );
    const card = renderer.container.queryAll((n) => n.props.testID === "card")[0];
    expect(card?.type).toBe("View");
    expect(renderer.container.queryAll((n) => n.type === "Ionicons")).toHaveLength(0);
    expect(texts(renderer.container)).toEqual(["ETH · Buy · Limit", "0.5 @ 2,300"]);
    await act(async () => renderer.unmount());
  });

  it("行尾小图槽：传了就渲染在值前，不传不占位", async () => {
    const renderer = await render(
      <ChatAssetCard
        sym="BTC"
        title="BTC · 1h"
        subtitle="High 82100"
        chart={<View testID="spark" />}
        value={{ text: "+1.5%", tone: "long" }}
      />,
    );
    expect(renderer.container.queryAll((n) => n.props.testID === "spark")).toHaveLength(1);
    expect(texts(renderer.container)).toEqual(["BTC · 1h", "High 82100", "+1.5%"]);
    await act(async () => renderer.unmount());
  });

  it("行首槽：传 leading 时替换币标", async () => {
    const renderer = await render(
      <ChatAssetCard leading={<View testID="icon" />} title="Portfolio" subtitle="Value 1 USD" />,
    );
    expect(renderer.container.queryAll((n) => n.props.testID === "icon")).toHaveLength(1);
    expect(renderer.container.queryAll((n) => n.type === "Coin")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});
