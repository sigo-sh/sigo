// 限价框键入期闸的回归用例（SIGLA-807 追加）。
//
// 换代前本件**没有闸**，把非法 tick 原样捅进内核 reducer，靠 `invalidPricePrecision` 拒绝 +
// `OrderForm` 一行红字收场。设备实测两个后果：非法字符肉眼可见 ~167ms（RN 受控框的「渲染 → 回退」
// 一跳），且红字被拒后永不消失。两条断言分别把两档闸钉住：
//   · `maxLength` —— native 同步档，超长按键在 native 层就被吞，压根不产生 onChangeText。
//   · `acceptsPriceInput` —— JS 兜底档，粘贴这类绕开长度上限的路径不得把非法值往上抛。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { TicketPriceField } from "./TicketPriceField";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/foundation/radius")),
  ...(await vi.importActual("../../ui/patterns/field/Field")),
}));
// 浮动 label 的 CSS transitions 载体（ADR-0136 决策 2）——真身在 jsdom 下 import 即炸。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#6b7280" }),
}));
// `useNumericDoneLabel`（键盘「完成」条）走非-macro 的 `@lingui/react`，没有 I18nProvider 会抛。
// macro 展开后 `<Trans>` 也落在这个包上，两件一起替身。
vi.mock("@lingui/react", () => ({
  Trans: ({ message, id }: { message?: string; id?: string }) => message ?? id ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: unknown }) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));

// ETH szDecimals=4 ⇒ 小数位上限 6-4 = 2；`2692.x` 这个量级上咬住的是 5 sig figs。
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function render(value: string) {
  const onChangeText = vi.fn();
  const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
  const element: ReactElement = (
    <TicketPriceField
      testID="field"
      bestTestID="best"
      label="Price"
      value={value}
      onChangeText={onChangeText}
      market={market}
      side="buy"
      onBest={vi.fn()}
    />
  );
  act(() => renderer.render(element));
  const input = renderer.container.queryAll(
    (candidate: TestInstance) => candidate.props.testID === "field",
  )[0];
  const best = renderer.container.queryAll(
    (candidate: TestInstance) => candidate.props.testID === "best",
  )[0];
  if (input === undefined || best === undefined) throw new Error("Missing input");
  return { input, best, onChangeText };
}

describe("TicketPriceField 键入期闸", () => {
  it("已到位数上限时把 maxLength 钉死在当前长度——按键在 native 层就被吞", () => {
    expect(render("2692.6").input.props.maxLength).toBe("2692.6".length);
  });

  it("还能再长时不设 maxLength，不误挡合法输入", () => {
    expect(render("2692").input.props.maxLength).toBeUndefined();
    expect(render("").input.props.maxLength).toBeUndefined();
  });

  it("JS 兜底档：非法 tick 不往上抛（粘贴这类绕开长度上限的路径）", () => {
    const { input, onChangeText } = render("2692.6");
    act(() => (input.props as { onChangeText: (t: string) => void }).onChangeText("2692.65"));
    expect(onChangeText).not.toHaveBeenCalled();
  });

  it("Best 与票据档输入框同一外框：高 48、圆角 12", () => {
    const { best } = render("");
    expect(best.props.style).toEqual({ height: 48, borderRadius: 12 });
  });

  it("合法输入照常往上抛，并做字符级清洗", () => {
    const { input, onChangeText } = render("2692.6");
    act(() => (input.props as { onChangeText: (t: string) => void }).onChangeText("2692.7"));
    expect(onChangeText).toHaveBeenCalledWith("2692.7");
  });
});
