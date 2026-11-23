import { describe, expect, it } from "vitest";

import type { HlIsolatedMarginIntent } from "../protocol/hlPositionSettingsProtocol";
import { leverageProblemOf, marginApplied, quoteIsolatedMargin } from "./hlPositionSettings";

// 判官：docs/spikes/hl-twap-margin-leverage/FINDINGS.md（testnet ETH 逐仓多 0.0268，maxLeverage 25，mark 2240.8）。

const INTENT: HlIsolatedMarginIntent = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "isolated_margin",
  coin: "ETH",
  asset: 4,
  label: "ETH",
  positionSide: "long",
  amountUsd: "5",
  targetLeverage: null,
};
const MARKET = { assetId: 4, markPx: "2240.8", maxLeverage: 25 };
const POSITION = {
  side: "long" as const,
  absSize: "0.0268",
  marginMode: "isolated" as const,
  marginUsed: "11.983664",
  liquidationPx: "1830.2534267438",
  rawUsd: "-48.069776",
};

describe("quoteIsolatedMargin", () => {
  it("M1 实测：+5 后 HL 强平价 1639.88——锚定 HL 权威值叠公式位移", () => {
    const quoted = quoteIsolatedMargin(INTENT, MARKET, POSITION, "t");
    if (!quoted.ok) throw new Error(quoted.message);
    expect(quoted.ntli).toBe("5000000");
    expect(quoted.quote).toMatchObject({
      amountUsd: "5.00",
      marginUsd: "11.98",
      newMarginUsd: "16.98",
      positionValueUsd: "60.05",
    });
    expect(Number(quoted.quote.newLiquidationPx)).toBeCloseTo(1639.88, 1);
  });

  it("无 HL 强平价时按 mark 口径算绝对值（pos0 实测 1830.25）", () => {
    const quoted = quoteIsolatedMargin(
      { ...INTENT, amountUsd: "0.01" },
      MARKET,
      { ...POSITION, liquidationPx: null },
      "t",
    );
    if (!quoted.ok) throw new Error(quoted.message);
    expect(Number(quoted.quote.newLiquidationPx)).toBeCloseTo(1829.9, 0);
  });

  it("减到 max(维持, 10% 名义) 地板以下即拒（M3b 实测 −10 被拒）；−1.9 可以", () => {
    expect(
      quoteIsolatedMargin({ ...INTENT, amountUsd: "-10" }, MARKET, POSITION, "t"),
    ).toMatchObject({ ok: false, error: "invalid_input" });
    expect(
      quoteIsolatedMargin({ ...INTENT, amountUsd: "-1.9" }, MARKET, POSITION, "t"),
    ).toMatchObject({
      ok: true,
      ntli: "-1900000",
    });
  });

  it("目标杠杆 → 金额向零取整到美分；超该币上限 / 已在目标 / 全仓 / 方向不对都拒", () => {
    const toThree = quoteIsolatedMargin(
      { ...INTENT, amountUsd: null, targetLeverage: "3" },
      MARKET,
      POSITION,
      "t",
    );
    // 60.05344 ÷ 3 − 11.983664 = 8.0341...
    expect(toThree).toMatchObject({ ok: true, quote: { amountUsd: "8.03" } });
    expect(
      quoteIsolatedMargin(
        { ...INTENT, amountUsd: null, targetLeverage: "26" },
        MARKET,
        POSITION,
        "t",
      ),
    ).toMatchObject({ ok: false, error: "invalid_input" });
    expect(
      quoteIsolatedMargin({ ...INTENT }, MARKET, { ...POSITION, marginMode: "cross" }, "t"),
    ).toMatchObject({ ok: false, error: "not_isolated" });
    expect(
      quoteIsolatedMargin({ ...INTENT, positionSide: "short" }, MARKET, POSITION, "t"),
    ).toMatchObject({ ok: false, error: "no_position" });
  });

  it("回读：rawUsd 变了这次的金额即生效（M1 实测 −48.07 → −43.07）", () => {
    expect(marginApplied("-48.069776", "-43.069776", "5.00")).toBe(true);
    expect(marginApplied("-48.069776", "-48.069776", "5.00")).toBe(false);
    expect(marginApplied(null, "-43.069776", "5.00")).toBeNull();
  });
});

describe("leverageProblemOf", () => {
  const STATE = {
    maxLeverage: 25,
    onlyIsolated: false,
    currentLeverage: 5,
    currentMarginMode: "isolated" as const,
    positionSize: "0.0268",
  };
  it("L2：超 maxLeverage；L7：有仓位换模式；只许逐仓的币设全仓；与现设置相同", () => {
    expect(
      leverageProblemOf({ leverage: 26, marginMode: "isolated", label: "ETH" }, STATE),
    ).toMatchObject({
      error: "invalid_input",
    });
    expect(
      leverageProblemOf({ leverage: 5, marginMode: "cross", label: "ETH" }, STATE),
    ).toMatchObject({
      error: "margin_mode_locked",
    });
    expect(
      leverageProblemOf(
        { leverage: 5, marginMode: "cross", label: "ETH" },
        { ...STATE, positionSize: null, onlyIsolated: true },
      ),
    ).toMatchObject({ error: "invalid_input" });
    expect(
      leverageProblemOf({ leverage: 5, marginMode: "isolated", label: "ETH" }, STATE),
    ).toMatchObject({
      error: "invalid_input",
    });
    expect(
      leverageProblemOf({ leverage: 5, marginMode: "isolated", label: "ETH" }, STATE, {
        allowUnchanged: true,
      }),
    ).toBeNull();
    expect(
      leverageProblemOf({ leverage: 10, marginMode: "isolated", label: "ETH" }, STATE),
    ).toBeNull();
  });
});
