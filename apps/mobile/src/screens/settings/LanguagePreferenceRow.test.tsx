// SIGLA-796 AC3：Language 从 `fill` 铺满改为一行 + ChoiceSheet，整屏可正常滚动。
// SIGLA-1908：选择 sheet 由本行自持（真 `Sheet` + 原生替身），选中即写 locale store 并关闭。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nativeSheetFake } from "../../ui/testing";
import { LanguagePreferenceRow } from "./LanguagePreferenceRow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ locale: "en-US" as string, setLocale: vi.fn() }));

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
vi.mock("../../platform/i18n/localeStore", () => ({
  useMobileLocaleStore: (selector: (state: { locale: string; setLocale: () => void }) => unknown) =>
    selector({ locale: mocks.locale, setLocale: mocks.setLocale }),
}));
vi.mock("../../ui", async () => {
  const { ChoiceSheetFake } = await import("../../ui/testing");
  return {
    ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
    SettingsRow: (props: { label: string; value: string; testID: string; onPress: () => void }) =>
      createElement("SettingsRow", props),
    ChoiceSheet: ChoiceSheetFake,
  };
});

const roots: ReturnType<typeof createRoot>[] = [];

function render(): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<LanguagePreferenceRow />));
  roots.push(renderer);
  return renderer.container;
}

describe("LanguagePreferenceRow", () => {
  beforeEach(() => {
    mocks.locale = "en-US";
    mocks.setLocale.mockReset();
  });
  afterEach(() => act(() => roots.splice(0).forEach((root) => root.unmount())));

  it("行值展示当前语言名", () => {
    const row = render().queryAll((e) => e.type === "SettingsRow")[0];
    expect(row?.props.value).toBe("English");
  });

  it("点行呈现自持 sheet，选中语言即写 store 并关闭", async () => {
    const container = render();
    const row = container.queryAll((e) => e.type === "SettingsRow")[0];
    await act(async () => (row?.props.onPress as () => void)());
    const current = container.queryAll(
      (e) => e.props.accessibilityRole === "radio" && e.props.accessibilityState.selected,
    );
    expect(current.map((e) => e.props.testID)).toEqual(["language-choice-en-US"]);

    const target = container.queryAll((e) => e.props.testID === "language-choice-zh-CN")[0];
    await act(async () => (target?.props.onPress as () => void)());
    expect(mocks.setLocale).toHaveBeenCalledWith("zh-CN");
    expect(nativeSheetFake.sheet("language-sheet").dismissCalls).toBe(1);
    expect(container.queryAll((e) => e.props.testID === "language-choice-sheet")).toHaveLength(0);
  });
});
