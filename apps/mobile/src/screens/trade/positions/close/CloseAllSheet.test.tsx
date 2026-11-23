// 全部平仓确认键的两种形态（SIGLA-1027）：Hold to close all positions 关 = 单击提交（现状不变）；
// 开 = 长按满 HOLD_TO_CLOSE_ALL_MS 恰好提交一次，提前松手不提交、进度归零。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type CloseAllItem } from "@sigla/perps";
import { PerpMarket, Position } from "@sigla/perps/testing";
import { HOLD_TO_CLOSE_ALL_MS } from "@sigla/trade-settings";

import { CloseAllSheet } from "./CloseAllSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
}));
vi.mock("../../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => undefined,
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ short: "short", foreground: "foreground" }),
}));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../../../ui/trading/stat/Stat")),
  Button: (
    await vi.importActual<typeof import("../../../../ui")>(
      "../../../../ui/primitives/button/Button",
    )
  ).Button,
  HoldButton: (
    await vi.importActual<typeof import("../../../../ui")>(
      "../../../../ui/patterns/hold-button/HoldButton",
    )
  ).HoldButton,
  Coin: () => null,
  Tag: "Text",
}));

const items: CloseAllItem[] = [
  {
    position: new Position({
      coin: "BTC",
      signedSize: "0.5",
      entryPrice: "100000",
      leverage: 20,
      marginMode: "cross",
    }),
    market: new PerpMarket({
      coin: "BTC",
      assetIndex: 0,
      szDecimals: 3,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    }),
  },
];

function renderSheet(holdToConfirm: boolean, locked = false) {
  const onConfirm = vi.fn();
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <CloseAllSheet
        items={items}
        isSubmitting={false}
        locked={locked}
        holdToConfirm={holdToConfirm}
        onConfirm={onConfirm}
      />,
    ),
  );
  const pressable = (): TestInstance => {
    const match = renderer.container.queryAll(
      (element) => element.props.testID === "close-all-submit" && element.type === "Pressable",
    )[0];
    if (match === undefined) throw new Error("Missing close-all-submit");
    return match;
  };
  const progressWidth = () =>
    renderer.container.queryAll(
      (element) => element.props.testID === "close-all-submit-progress",
    )[0]?.props.style.width;
  return { renderer, onConfirm, pressable, progressWidth };
}

function label(node: TestInstance): string {
  return node
    .queryAll((element) => element.type === "Text", { matchDeepestOnly: false })
    .flatMap((text) => text.children)
    .filter((child): child is string => typeof child === "string")
    .join("");
}

describe("CloseAllSheet 确认键（SIGLA-1027）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("Hold 关：单击即提交，文案不变", async () => {
    const { renderer, onConfirm, pressable } = renderSheet(false);
    expect(label(pressable())).toBe("Close all");
    act(() => pressable().props.onPress());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("Hold 开：文案为 Hold to Market Close，无 onPress；按满时长恰好提交一次", async () => {
    const { renderer, onConfirm, pressable, progressWidth } = renderSheet(true);
    expect(label(pressable())).toBe("Hold to Market Close");
    expect(pressable().props.onPress).toBeUndefined();

    act(() => pressable().props.onPressIn());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS / 2));
    expect(progressWidth()).not.toBe("0%");
    expect(onConfirm).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS * 2));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(progressWidth()).toBe("100%");
    await act(async () => renderer.unmount());
  });

  it("上次结果不明（locked）：两档确认键都锁死，不发第二次整批", async () => {
    for (const hold of [false, true]) {
      const { renderer, onConfirm, pressable } = renderSheet(hold, true);
      expect(pressable().props.disabled).toBe(true);
      await act(async () => renderer.unmount());
      expect(onConfirm).not.toHaveBeenCalled();
    }
  });

  it("Hold 开：未满即松手不提交，进度归零", async () => {
    const { renderer, onConfirm, pressable, progressWidth } = renderSheet(true);

    act(() => pressable().props.onPressIn());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS - 200));
    act(() => pressable().props.onPressOut());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(progressWidth()).toBe("0%");
    await act(async () => renderer.unmount());
  });
});
