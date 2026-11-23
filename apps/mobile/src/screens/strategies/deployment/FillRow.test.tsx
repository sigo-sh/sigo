// 部署页 Fills 段的一行（SIGLA-2053，稿 `mobile-deployment` 的 fills）：实盘回执成交带结算信息——IOC 只成交了一部分标「Partial fill」
// 并写「成交量 of 下单量」；手续费还没对上 HL 实收标「Est.」。交易所上触发的成交、模拟成交不带结算信息，不标。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { Fill, FillSettlement } from "@sigla/strategy";

import { FillRow } from "./FillRow";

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
  Tag: "Tag",
  toneClass: (tone: string) => `text-${tone}`,
}));

const FILL: Fill = {
  orderId: "o-1",
  entryId: "L",
  side: "buy",
  action: "open",
  trigger: "market",
  time: Date.UTC(2026, 10, 7, 13),
  price: "98420",
  size: "0.052",
  notional: "5117.84",
  hlFee: "2.3",
  builderFee: "0.51",
} as unknown as Fill;

function render(settlement?: FillSettlement) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  act(() =>
    renderer.render(
      createElement(FillRow, {
        fill: FILL,
        coin: "BTC",
        last: false,
        ...(settlement === undefined ? {} : { settlement }),
      }),
    ),
  );
  return renderer;
}

const flatten = (node: TestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(flatten).join("");
const tags = (root: TestInstance) =>
  root.queryAll((element) => element.type === "Tag").map((tag) => [flatten(tag), tag.props.tone]);
const texts = (root: TestInstance) =>
  root.queryAll((element) => element.type === "Text").map(flatten);

describe("FillRow：实盘成交的部分成交与暂记手续费标记（SIGLA-2053）", () => {
  it("只成交了一部分：Partial fill（warning）+「成交量 of 下单量」；手续费暂记标 Est.", () => {
    const { container } = render({ provisional: true, requestedSize: "0.06" });

    expect(tags(container)).toEqual([
      ["Market", undefined],
      ["Partial fill", "warning"],
      ["Est.", undefined],
    ]);
    expect(texts(container)).toContain("0.052 of 0.06 BTC @ 98,420.00");
  });

  it("全部成交、手续费已按 HL 实收：不标", () => {
    const { container } = render({ provisional: false, requestedSize: null });

    expect(tags(container)).toEqual([["Market", undefined]]);
    expect(texts(container)).toContain("0.052 BTC @ 98,420.00");
  });

  it("不带结算信息（交易所触发、模拟成交）：不标", () => {
    const { container } = render();

    expect(tags(container)).toEqual([["Market", undefined]]);
    expect(texts(container)).toContain("Hyperliquid fee 2.30 · Builder fee 0.51");
  });
});
