// 仓位偏差 sheet 的对比卡（SIGLA-2053，稿 `mobile-deployment-sheet-drift`）：并排「Strategy」与「Exchange」的方向、
// 数量、开仓价，交易所上和记录不同的数值标 warning；下面一行说明偏差怎么来的（策略之外买入 / 卖出了多少，或全平）。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { DriftCompare } from "./DriftCompare";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (
    d: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) =>
    typeof d === "string"
      ? d
      : (d.message ?? d.id ?? "").replace(/\{(\w+)\}/g, (_, key: string) =>
          String(d.values?.[key] ?? ""),
        );
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" }, t: translate }),
  };
});
vi.mock("../../../ui", () => ({
  Card: "Card",
  toneClass: (tone: string | undefined) => (tone === undefined ? "" : `text-${tone}`),
}));

function render(
  recorded: { size: string; entryPrice: string | null },
  actual: { size: string; entryPrice: string | null },
) {
  const renderer = createRoot();
  act(() => renderer.render(createElement(DriftCompare, { coin: "BTC", recorded, actual })));
  return renderer.container;
}

const flatten = (node: TestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(flatten).join("");
const row = (root: TestInstance, testID: string) =>
  root
    .queryAll((element) => element.props.testID === testID)[0]!
    .queryAll((element) => element.type === "Text")
    .map((cell) => [flatten(cell), String(cell.props.className).includes("text-warning")]);
const caption = (root: TestInstance) =>
  flatten(root.queryAll((element) => element.props.testID === "deployment-drift-caption")[0]!);

describe("DriftCompare：偏差 sheet 并排对比方向、数量、开仓价（SIGLA-2053）", () => {
  it("策略之外加仓：数量与开仓价不同标 warning，方向一样不标；说明写买入了差额", () => {
    const root = render(
      { size: "0.052", entryPrice: "98420" },
      { size: "0.08", entryPrice: "99105.3" },
    );

    expect(row(root, "deployment-drift-side")).toEqual([
      ["Side", false],
      ["Long", false],
      ["Long", false],
    ]);
    expect(row(root, "deployment-drift-size")).toEqual([
      ["Size", false],
      ["0.052 BTC", false],
      ["0.08 BTC", true],
    ]);
    expect(row(root, "deployment-drift-entry")).toEqual([
      ["Entry price", false],
      ["98,420.00", false],
      ["99,105.30", true],
    ]);
    expect(caption(root)).toBe("0.028 BTC bought outside the strategy");
  });

  it("策略之外部分平仓：开仓价一样不标；说明写卖出了差额", () => {
    const root = render(
      { size: "0.052", entryPrice: "98420" },
      { size: "0.02", entryPrice: "98420" },
    );

    expect(row(root, "deployment-drift-entry")[2]).toEqual(["98,420.00", false]);
    expect(caption(root)).toBe("0.032 BTC sold outside the strategy");
  });

  it("策略之外全平：交易所一列没有仓位，三项都标；说明写全平", () => {
    const root = render({ size: "-1.25", entryPrice: "3400" }, { size: "0", entryPrice: null });

    expect(row(root, "deployment-drift-side")).toEqual([
      ["Side", false],
      ["Short", false],
      ["No position", true],
    ]);
    expect(row(root, "deployment-drift-size")[2]).toEqual(["—", true]);
    expect(row(root, "deployment-drift-entry")[2]).toEqual(["—", true]);
    expect(caption(root)).toBe("Whole position closed outside the strategy");
  });
});
