// SIGLA-868：tier 金额两态（有限上界收成单行 Row / 无有限上界的单句 fallback），换档不留旧值。
import { act } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { LeverageTierNote } from "./LeverageTierNote";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
// 编译后的 <Trans> 带 message + values；这里按 values 插值，才能断言真实金额而不是 `{1}` 占位符。
vi.mock("@lingui/react", () => ({
  Trans: ({
    id,
    message,
    values,
  }: {
    id: string;
    message?: string;
    values?: Record<string, unknown>;
  }) =>
    (message ?? id).replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? `{${key}}`)),
}));
vi.mock("../../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Row: ({ label, value }: { label: React.ReactNode; value: React.ReactNode }) =>
      React.createElement("Text", null, label, ": ", value),
  };
});

// HL testnet `meta.marginTables` 实测档位（2026-09-05 取自 api.hyperliquid-testnet.xyz/info；
// 公式见官方 https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margin-tiers）：
// ETH table 53 = [0→25x, 20000→10x, 50000→5x]；AVAX table 55 = [0→10x, 10000→5x]。
// 故最后一档（ETH ≤5x、AVAX ≤5x）没有下一档 lowerBound = 没有有限上界。
const AVAX = new PerpMarket({
  coin: "AVAX",
  assetIndex: 2,
  szDecimals: 2,
  maxLeverage: 10,
  onlyIsolated: false,
  isDelisted: false,
  marginTiers: [
    { lowerBound: new BigNumber(0), maxLeverage: 10 },
    { lowerBound: new BigNumber(10000), maxLeverage: 5 },
  ],
});

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
  marginTiers: [
    { lowerBound: new BigNumber(0), maxLeverage: 25 },
    { lowerBound: new BigNumber(20000), maxLeverage: 10 },
    { lowerBound: new BigNumber(50000), maxLeverage: 5 },
  ],
});

function collectText(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(collectText).join(" ");
}

function mountNote() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  return {
    async paint(market: PerpMarket, leverage: number): Promise<string> {
      await act(async () => {
        renderer.render(
          <LeverageTierNote
            selectedLeverage={leverage}
            maxPositionNotional={market.maxPositionNotionalAtLeverage(leverage)}
          />,
        );
      });
      return collectText(renderer.container);
    },
    async unmount(): Promise<void> {
      await act(async () => renderer.unmount());
    },
  };
}

describe("LeverageTierNote", () => {
  it("AVAX 10x 显示权威 tier 最大仓位金额", async () => {
    const note = mountNote();
    const text = await note.paint(AVAX, 10);

    expect(text).toContain("Max position size");
    expect(text).toContain("$10,000");
    await note.unmount();
  });

  it("ETH 逐档切换与 Web 同口径，且不留上一档金额", async () => {
    const note = mountNote();

    expect(await note.paint(ETH, 10)).toContain("$50,000");
    const at20 = await note.paint(ETH, 20);
    expect(at20).toContain("$20,000");
    expect(at20).not.toContain("$50,000");
    expect(await note.paint(ETH, 25)).toContain("$20,000");
    await note.unmount();
  });

  it("没有有限 tier 上界时不伪造金额、不宣称 unlimited", async () => {
    expect(ETH.maxPositionNotionalAtLeverage(1)).toBeNull();

    const note = mountNote();
    const text = await note.paint(ETH, 1);

    expect(text).toContain("Margin tiers set no max position size at 1x leverage.");
    expect(text).not.toContain("$0");
    expect(text).not.toContain("unlimited");
    await note.unmount();
  });

  it("换市场后金额同一快照更新，不混新旧值", async () => {
    const note = mountNote();
    const eth = await note.paint(ETH, 10);
    expect(eth).toContain("$50,000");

    const avax = await note.paint(AVAX, 10);
    expect(avax).toContain("$10,000");
    expect(avax).not.toContain("$50,000");
    await note.unmount();
  });
});
