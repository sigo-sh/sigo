import { describe, expect, it } from "vitest";

import type { HlTwapIntent } from "../protocol/hlTwapProtocol";
import { placedTwapIdOf, quoteHlTwap, spotAvailable, spotTwapShortfall } from "./hlTwap";

// 判官：docs/spikes/hl-twap-margin-leverage/FINDINGS.md（W1 spot PURR/USDC $105 / 5 min 受理）。

const SPOT: HlTwapIntent = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "twap",
  marketType: "spot",
  coin: "PURR/USDC",
  asset: 10_000,
  label: "PURR/USDC",
  side: "buy",
  size: null,
  notionalUsd: "105",
  minutes: 5,
  randomize: false,
  reduceOnly: false,
};

describe("quoteHlTwap", () => {
  it("W1：$105 按 mark 4.5342 换 24 PURR（金额模式向上取到 lot，与 spike 实受理的 24 一致），11 片", () => {
    const quoted = quoteHlTwap(
      SPOT,
      { assetId: 10_000, szDecimals: 0, markPx: "4.5342" },
      null,
      "t",
    );
    expect(quoted).toMatchObject({
      ok: true,
      quote: { size: "24", notionalUsd: "108.82", suborders: 11, leverage: null },
      wire: {
        asset: 10_000,
        isBuy: true,
        sz: "24",
        reduceOnly: false,
        minutes: 5,
        randomize: false,
      },
    });
  });

  it("恰好 $100 不会被截到 $100 以下", () => {
    const quoted = quoteHlTwap(
      { ...SPOT, marketType: "perp", notionalUsd: "100" },
      { assetId: 4, szDecimals: 4, markPx: "2241.7" },
      20,
      "t",
    );
    expect(quoted).toMatchObject({ ok: true, quote: { size: "0.0447", notionalUsd: "100.20" } });
  });

  it("数量不足一个 lot / 没有 mark", () => {
    expect(
      quoteHlTwap(
        { ...SPOT, notionalUsd: null, size: "0.5" },
        { assetId: 10_000, szDecimals: 0, markPx: "4.5" },
        null,
        "t",
      ),
    ).toMatchObject({ ok: false, error: "invalid_input" });
    expect(
      quoteHlTwap(SPOT, { assetId: 10_000, szDecimals: 0, markPx: "0" }, null, "t"),
    ).toMatchObject({
      ok: false,
      error: "connector_unavailable",
    });
  });
});

describe("spot 余额预检（W4：HL 不查余额）", () => {
  it("买看 USDC、卖看 base 的 total − hold", () => {
    const quote = { size: "23", notionalUsd: "104.29" };
    expect(spotAvailable("175.1781303", "10")).toBe("165.1781303");
    expect(
      spotTwapShortfall("buy", quote, { baseAvailable: "0", quoteAvailable: "104.29" }, "PURR"),
    ).toBeNull();
    expect(
      spotTwapShortfall("buy", quote, { baseAvailable: "0", quoteAvailable: "100" }, "PURR"),
    ).toContain("USDC");
    expect(
      spotTwapShortfall("sell", quote, { baseAvailable: "0.9958", quoteAvailable: "999" }, "PURR"),
    ).toContain("PURR");
  });
});

describe("placedTwapIdOf（驱逐后回读）", () => {
  const row = (twapId: number, timestamp: number, sz = "24.0") => ({
    twapId,
    state: { coin: "PURR/USDC", side: "buy" as const, sz, minutes: 5, timestamp },
  });
  it("同币 / 方向 / 量（数值相等）/ 分钟、提交后起跑的那条", () => {
    const wire = { isBuy: true, sz: "24", minutes: 5 };
    expect(placedTwapIdOf([row(1, 900), row(2, 2_000)], "PURR/USDC", wire, 1_500)).toBe(2);
    expect(placedTwapIdOf([row(1, 100)], "PURR/USDC", wire, 1_500)).toBeNull();
    expect(placedTwapIdOf([row(3, 2_000, "25")], "PURR/USDC", wire, 1_500)).toBeNull();
  });
});
