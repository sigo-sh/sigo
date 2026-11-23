// SIGLA-1084：mobile Number formatting 入口——四档单选 + 一键 Reset，读写 `@sigla/trade-settings`
// 同一 `numberFormat` 字段（与 web 同源，不另起存储）。
// SIGLA-1908：选择 sheet 由本行自持（真 `Sheet` + 原生替身），选中 / Reset 即写并关闭，取消不改值。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setNumberFormat } from "@sigla/trade-settings";

import { nativeSheetFake } from "../../ui/testing";
import { NumberFormatPreferenceRow } from "./NumberFormatPreferenceRow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id?: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
  }),
}));
vi.mock("../../ui", async () => {
  const { ChoiceSheetFake: Fake } = await import("../../ui/testing");
  return {
    ...(await vi.importActual("../../ui/primitives/button/Button")),
    ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
    SettingsRow: (props: { label: string; value: string; testID: string; onPress: () => void }) =>
      createElement("SettingsRow", props),
    ChoiceSheet: (props: Parameters<typeof Fake>[0] & { headerRight?: ReactNode }) =>
      createElement("View", null, props.headerRight, createElement(Fake, props)),
  };
});

const roots: ReturnType<typeof createRoot>[] = [];

function render(element: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(element));
  roots.push(renderer);
  return renderer.container;
}

function row(container: TestInstance): TestInstance {
  const found = container.queryAll((e) => e.type === "SettingsRow")[0];
  if (found === undefined) throw new Error("Number format row not rendered");
  return found;
}

/** 点行 → 自持 sheet 呈现，body 就在本行子树里。 */
async function openChoice(container: TestInstance): Promise<TestInstance> {
  await act(async () => (row(container).props.onPress as () => void)());
  return container;
}

async function pressByTestID(container: TestInstance, testID: string): Promise<void> {
  const target = container.queryAll((e) => e.props.testID === testID)[0];
  if (target === undefined) throw new Error(`Missing ${testID}`);
  await act(async () => (target.props.onPress as () => void)());
}

/** 从共享 store 读回当前档：重新渲染一行看它的值（不碰 store 内部）。 */
function currentRowValue(): unknown {
  return row(render(<NumberFormatPreferenceRow />)).props.value;
}

describe("NumberFormatPreferenceRow", () => {
  afterEach(() => {
    act(() => roots.splice(0).forEach((root) => root.unmount()));
    act(() => setNumberFormat("1,234.56"));
  });

  it("行值展示当前档位（默认 1,234.56）", () => {
    expect(row(render(<NumberFormatPreferenceRow />)).props.value).toBe("1,234.56");
  });

  it("sheet 列出官方 4 档，选中即写共享 store 并关 sheet", async () => {
    const sheet = await openChoice(render(<NumberFormatPreferenceRow />));
    const options = sheet.queryAll((e) => e.props.accessibilityRole === "radio");
    expect(options.map((o) => o.props.accessibilityLabel as string)).toEqual([
      "1,234.56",
      "1.234,56",
      "1234,56",
      "1 234,56",
    ]);

    await pressByTestID(sheet, "number-format-choice-dot-comma");
    expect(currentRowValue()).toBe("1.234,56");
    expect(nativeSheetFake.sheet("number-format-sheet").dismissCalls).toBe(1);
  });

  it("一键 Reset 回默认档并关 sheet", async () => {
    act(() => setNumberFormat("1 234,56"));
    const sheet = await openChoice(render(<NumberFormatPreferenceRow />));

    await pressByTestID(sheet, "number-format-reset");
    expect(currentRowValue()).toBe("1,234.56");
    expect(nativeSheetFake.sheet("number-format-sheet").dismissCalls).toBe(1);
  });

  it("取消不改档位", async () => {
    act(() => setNumberFormat("1234,56"));
    const container = render(<NumberFormatPreferenceRow />);
    await openChoice(container);
    await act(async () => nativeSheetFake.sheet("number-format-sheet").userDismiss());
    expect(currentRowValue()).toBe("1234,56");
  });
});
