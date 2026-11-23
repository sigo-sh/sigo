// 下单卡行原语的形态用例——`TicketAvailableRow` 的数值挂件槽（SIGLA-598）+ `TicketSummaryRow` 的自持释义 sheet
// （ADR-0233，SIGLA-1911）。
import { act, createElement, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Sheet, useSheet, useSheetWith, type SheetController, type SubjectSheet } from "../../ui";
import { nativeSheetFake } from "../../ui/testing";
import {
  TicketAvailableRow,
  TicketMetricInfoSheet,
  TicketSummaryRow,
  type TicketMetricInfo,
} from "./TicketRows";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/row/Row")),
  ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
  InfoSheet: (props: Record<string, unknown>) => createElement("InfoSheet", props),
}));
vi.mock("@lingui/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
}));

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

function renderRow(adornment?: ReactNode) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <TicketAvailableRow value="$100" testID="ticket-available" adornment={adornment} />,
    ),
  );
  return renderer;
}

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

describe("TicketAvailableRow", () => {
  it("挂件跟在数值右侧，与数值同一组不另起一行", async () => {
    const renderer = renderRow(createElement("Adornment", { testID: "ticket-adornment" }));
    const adornment = findByTestId(renderer.container, "ticket-adornment");
    const valueGroup = renderer.container.queryAll(
      (element) =>
        element.type === "View" &&
        element.queryAll((child) => child.props.testID === "ticket-available").length === 1,
    );

    // 数值组既含数值也含挂件 ⇒ 挂件没被甩进独立的行。
    expect(valueGroup.at(-1)?.queryAll((child) => child === adornment)).toHaveLength(1);
    expect(findByTestId(renderer.container, "ticket-available").children.join("")).toBe("$100");

    await act(async () => renderer.unmount());
  });

  it("不传挂件时只有标签与值", async () => {
    const renderer = renderRow();

    expect(
      renderer.container.queryAll((element) => element.props.testID === "ticket-adornment"),
    ).toHaveLength(0);
    expect(findByTestId(renderer.container, "ticket-available").children.join("")).toBe("$100");

    await act(async () => renderer.unmount());
  });
});

describe("TicketSummaryRow 释义", () => {
  const info = { title: "Fees", description: "Taker 0.045%", testID: "ticket-fees-label" };

  it("点标签呈现本行自持的释义 sheet，Done 关闭；不带释义的行不声明 sheet", async () => {
    nativeSheetFake.reset();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <TicketSummaryRow label="Fees" value="$1" info={info} />
          <TicketSummaryRow label="Order Value" value="$100" />
        </I18nProvider>,
      ),
    );
    expect(
      nativeSheetFake.sheets().filter((s) => s.testID === "ticket-metric-info-native-sheet"),
    ).toHaveLength(1);

    const label = findByTestId(renderer.container, "ticket-fees-label");
    await act(async () => (label.props.onPress as () => void)());
    const [body] = renderer.container.queryAll((node) => node.type === "InfoSheet");
    expect(body?.props).toMatchObject({ title: "Fees", description: "Taker 0.045%" });

    await act(async () => (body?.props.onClose as () => void)());
    expect(nativeSheetFake.sheet("ticket-metric-info-native-sheet").mounted).toBe(false);
    await act(async () => renderer.unmount());
  });
});

describe("TicketMetricInfoSheet 叠放", () => {
  it("声明在父 sheet body 里即叠放其上：Done 只关释义，父 sheet 与其状态保留", async () => {
    nativeSheetFake.reset();
    let parent: SheetController<void> | undefined;
    let info: SubjectSheet<TicketMetricInfo, void> | undefined;
    function Host() {
      parent = useSheet();
      info = useSheetWith<TicketMetricInfo>();
      return (
        <Sheet controller={parent} testID="parent-native-sheet">
          <TicketMetricInfoSheet sheet={info} />
        </Sheet>
      );
    }
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <Host />
        </I18nProvider>,
      ),
    );
    let parentOutcome: Promise<unknown> | undefined;
    await act(async () => {
      parentOutcome = parent?.present();
    });
    await act(async () => {
      void info?.present({ title: "Fees", description: "Taker 0.045%" });
    });
    expect(nativeSheetFake.sheet("ticket-metric-info-native-sheet").mounted).toBe(true);
    expect(nativeSheetFake.sheet("parent-native-sheet").mounted).toBe(true);

    const [body] = renderer.container.queryAll((node) => node.type === "InfoSheet");
    await act(async () => (body?.props.onClose as () => void)());
    expect(nativeSheetFake.sheet("ticket-metric-info-native-sheet").mounted).toBe(false);
    expect(nativeSheetFake.sheet("parent-native-sheet").mounted).toBe(true);

    await act(async () => parent?.cancel());
    await expect(parentOutcome).resolves.toEqual({ status: "cancelled" });
    await act(async () => renderer.unmount());
  });
});
