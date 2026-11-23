// SIGLA-503：下单配置行两个入口恒在（Account Type 已下线，见 apps/mobile/src/screens/settings/account/preferences/）。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LeverageMarginPills } from "./LeverageMarginPills";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
// 替身入口，免得真 Button 把 reanimated 等拖进来。只保留本文件要点的 Pressable / 文案。
vi.mock("../../../../ui", async () => {
  const { createElement } = await import("react");
  return {
    Button: ({
      children,
      onPress,
      testID,
      disabled,
    }: {
      children: string;
      onPress?: () => void;
      testID?: string;
      disabled?: boolean;
    }) =>
      createElement(
        "Pressable",
        { onPress, testID, disabled },
        createElement("Text", null, children),
      ),
  };
});
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));

const onOpenMarginMode = vi.fn();
const onOpenLeverage = vi.fn();

function pill(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function label(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(label).join("");
}

async function render() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      <LeverageMarginPills
        marginMode="cross"
        leverage={20}
        onOpenMarginMode={onOpenMarginMode}
        onOpenLeverage={onOpenLeverage}
      />,
    );
  });
  return renderer;
}

describe("LeverageMarginPills", () => {
  beforeEach(() => {
    onOpenMarginMode.mockReset();
    onOpenLeverage.mockReset();
  });

  it("两个入口恒在，各读自己的逐币权威态", async () => {
    const renderer = await render();

    expect(label(pill(renderer.container, "trade-margin-mode"))).toBe("Cross");
    expect(label(pill(renderer.container, "trade-leverage"))).toBe("20×");

    await act(async () => renderer.unmount());
  });

  it("两个入口互不触发对方回调", async () => {
    const renderer = await render();

    await act(async () => pill(renderer.container, "trade-margin-mode").props.onPress());
    expect(onOpenMarginMode).toHaveBeenCalledTimes(1);
    expect(onOpenLeverage).not.toHaveBeenCalled();

    await act(async () => pill(renderer.container, "trade-leverage").props.onPress());
    expect(onOpenLeverage).toHaveBeenCalledTimes(1);
    expect(onOpenMarginMode).toHaveBeenCalledTimes(1);

    await act(async () => renderer.unmount());
  });
});
