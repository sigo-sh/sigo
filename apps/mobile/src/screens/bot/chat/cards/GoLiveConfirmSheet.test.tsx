// 对话开实盘卡的确认 sheet（2026-11-23 策略稿裁决第 1 条）：和开实盘流程确认步同一套必勾项，勾齐了 Go live 才可点、点了以 true 确认。
import { act, type ReactNode } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { GoLiveConfirmSheet } from "./GoLiveConfirmSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
// macro 编译成 `@lingui/react` 的 `useLingui()._`：替身原样回英文源串
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../../../ui", () => ({
  Sheet: ({ children }: { children: ReactNode }) => children,
  SheetHeader: "SheetHeader",
  SheetScrollView: "SheetScrollView",
  sheetBodyListMaxHeight: (height: number) => height * 0.7,
  Button: "Button",
  Card: "Card",
  Checkbox: "Checkbox",
}));

const TEST_ID = "card-go-live";

async function render(needsSampleAck: boolean) {
  const controller = { present: vi.fn(), confirm: vi.fn(), cancel: vi.fn() };
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <GoLiveConfirmSheet
        controller={controller}
        needsSampleAck={needsSampleAck}
        testID={TEST_ID}
      />,
    ),
  );
  return { renderer, controller };
}

const byTestID = (renderer: Root, testID: string): TestInstance | undefined =>
  renderer.container.queryAll(
    (element) => (element.props as { testID?: string }).testID === testID,
  )[0];
const press = async (renderer: Root, testID: string) =>
  act(async () => (byTestID(renderer, testID)!.props as { onPress: () => void }).onPress());
const goLiveDisabled = (renderer: Root) =>
  (byTestID(renderer, `${TEST_ID}-go-live`)!.props as { disabled: boolean }).disabled;

describe("GoLiveConfirmSheet", () => {
  it("勾上「会亏真钱」之前 Go live 不可点；勾上后点了以 true 确认", async () => {
    const { renderer, controller } = await render(false);
    expect(byTestID(renderer, "live-start-sample-ack")).toBeUndefined();
    expect(goLiveDisabled(renderer)).toBe(true);
    await press(renderer, "live-start-ack");
    expect(goLiveDisabled(renderer)).toBe(false);
    await press(renderer, `${TEST_ID}-go-live`);
    expect(controller.confirm).toHaveBeenCalledWith(true);
    await act(async () => renderer.unmount());
  });

  it("回测样本偏少：两项都勾上才可点", async () => {
    const { renderer } = await render(true);
    await press(renderer, "live-start-ack");
    expect(goLiveDisabled(renderer)).toBe(true);
    await press(renderer, "live-start-sample-ack");
    expect(goLiveDisabled(renderer)).toBe(false);
    await act(async () => renderer.unmount());
  });
});
