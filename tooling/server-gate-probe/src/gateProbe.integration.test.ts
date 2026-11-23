/**
 * 三道 `/server` 门 × 真 workerd（SIGLA-1651）。
 *
 * `createInfoClient` 造的 mainnet `InfoClient` 原样上场，只把出站 `fetch` 换成录好的响应：
 * 字段形状取自 2026-10-24 mainnet `/info` 实录（HLP vault 当时无持仓，`assetPositions` 按 HL 文档形状补齐），
 * 数值钉到各 context 单测夹具上，于是这里算出的数与 App 同一份公式**逐字相等**：
 * - funding 年化：BTC `-0.000443`/h → `-3.8807`（`FundingComparisonCalculator.test` 五档换算夹具）；
 * - 保证金率：主 DEX 风险切片 = `AccountModeSummary.test` 的 `PERPS_RISK[0]` → manual `0.05`；
 * - 强平距离：mark `81726` / liq `73553.4` → `0.1`（`LiquidationCalculator.test` 同一组数）。
 */
import { SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMainnetInfoClient, readGateProbe } from "./index";

const USER = "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303";

const META_AND_ASSET_CTXS = [
  {
    universe: [
      { szDecimals: 5, name: "BTC", maxLeverage: 40, marginTableId: 56 },
      { szDecimals: 4, name: "ETH", maxLeverage: 25, marginTableId: 55 },
    ],
    marginTables: [],
    collateralToken: 0,
  },
  [
    {
      funding: "-0.000443",
      openInterest: "45263.53468",
      prevDayPx: "81261.0",
      dayNtlVlm: "2133430216.1020102501",
      premium: "0.0000734152",
      oraclePx: "81727.0",
      markPx: "81726.0",
      midPx: "81733.5",
      impactPxs: ["81733.0", "81734.2"],
      dayBaseVlm: "26158.31996",
    },
    {
      funding: "0.0000125",
      openInterest: "1083916.6404000004",
      prevDayPx: "2379.7",
      dayNtlVlm: "584641995.2878793478",
      premium: "-0.0002367139",
      oraclePx: "2407.97",
      markPx: "2407.1",
      midPx: "2407.35",
      impactPxs: ["2407.3", "2407.4"],
      dayBaseVlm: "244117.5324000001",
    },
  ],
];

const CLEARINGHOUSE_STATE = {
  marginSummary: {
    accountValue: "100.25",
    totalNtlPos: "80.5",
    totalRawUsd: "19.75",
    totalMarginUsed: "18.5",
  },
  crossMarginSummary: {
    accountValue: "90",
    totalNtlPos: "70",
    totalRawUsd: "20",
    totalMarginUsed: "8",
  },
  crossMaintenanceMarginUsed: "4.5",
  withdrawable: "200",
  assetPositions: [
    {
      type: "oneWay",
      position: {
        coin: "BTC",
        szi: "0.00085",
        leverage: { type: "cross", value: 10 },
        entryPx: "80255.0",
        positionValue: "69.4671",
        unrealizedPnl: "1.25",
        returnOnEquity: "0.156",
        liquidationPx: "73553.4",
        marginUsed: "8",
        maxLeverage: 40,
        cumFunding: { allTime: "0.01", sinceOpen: "0.01", sinceChange: "0.01" },
      },
    },
    {
      type: "oneWay",
      position: {
        coin: "ETH",
        szi: "-0.0046",
        leverage: { type: "isolated", value: 1, rawUsd: "21.5" },
        entryPx: "2353.0",
        positionValue: "11.07266",
        unrealizedPnl: "-0.25",
        returnOnEquity: "-0.023",
        liquidationPx: null,
        marginUsed: "10.5",
        maxLeverage: 25,
        cumFunding: { allTime: "0.0", sinceOpen: "0.0", sinceChange: "0.0" },
      },
    },
  ],
  time: 1792774532113,
};

const SPOT_CLEARINGHOUSE_STATE = {
  balances: [{ coin: "USDC", token: 0, hold: "0.0", total: "25", entryNtl: "0.0" }],
};

const PORTFOLIO = [
  [
    "day",
    {
      accountValueHistory: [
        [1792688118657, "100.0"],
        [1792774518657, "100.25"],
      ],
      pnlHistory: [
        [1792688118657, "0.0"],
        [1792774518657, "1.0"],
      ],
      vlm: "150.5",
    },
  ],
  [
    "week",
    {
      accountValueHistory: [[1792774518657, "100.25"]],
      pnlHistory: [[1792774518657, "1.0"]],
      vlm: "150.5",
    },
  ],
];

const RECORDED: Readonly<Record<string, unknown>> = {
  metaAndAssetCtxs: META_AND_ASSET_CTXS,
  clearinghouseState: CLEARINGHOUSE_STATE,
  spotClearinghouseState: SPOT_CLEARINGHOUSE_STATE,
  portfolio: PORTFOLIO,
};

/** 出站 `/info` 按 `type` 回录好的响应；别的一律 500，免得漏录的读悄悄打到真上游。 */
function replayMainnetInfo(): string[] {
  const seen: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as { readonly type?: string };
    seen.push(`${url} ${body.type ?? "?"}`);
    const recorded = body.type === undefined ? undefined : RECORDED[body.type];
    return recorded === undefined
      ? new Response("not recorded", { status: 500 })
      : Response.json(recorded);
  });
  return seen;
}

describe("三道 /server 门在 workerd 里同口径算数", () => {
  let seen: string[];

  beforeEach(() => {
    seen = replayMainnetInfo();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("强平距离 / 保证金率 / funding 年化与各 context 单测夹具逐字相等", async () => {
    const report = await readGateProbe(createMainnetInfoClient(), USER, "disabled");

    expect(report.fundingApr).toEqual({ BTC: "-3.8807", ETH: "0.1095" });
    expect(report.liqDistance).toEqual({ BTC: "0.1", ETH: null });
    expect(report.marginRatio).toBe("0.05");
    expect(report.portfolioRanges).toEqual(["day", "week"]);
    // 固定读 mainnet，且只发了这四类读。
    expect(new Set(seen)).toEqual(
      new Set(
        ["metaAndAssetCtxs", "clearinghouseState", "spotClearinghouseState", "portfolio"].map(
          (type) => `https://api.hyperliquid.xyz/info ${type}`,
        ),
      ),
    );
  });

  it("Worker 入口（`SELF` = wrangler main）经同一条路径出 JSON", async () => {
    const res = await SELF.fetch(`https://probe.local/?user=${USER}`);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ marginRatio: "0.05", liqDistance: { BTC: "0.1" } });
  });
});
