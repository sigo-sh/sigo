// `hl__get_candles` / `hl__get_portfolio_performance`（SIGLA-1824）× 主缝：真 domain + application + 三道 `/server` 门的
// repository + SDK InfoClient，替身只换出站 fetch（`@sigla/bot/testing` 的预录响应，mainnet / testnet 同一套）。断言外部可观察的输出（外壳 + 十进制串
// 逐字 + 卡片）；数值夹具与 App 公式的对账见 fakeHyperliquid.ts 头注。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ToolNetwork } from "@sigla/agent-tooling";
import { createInfoClientOver, NetworkConfig, type Address } from "@sigla/shared-kernel/server";

import {
  FAKE_HL_NOW,
  FAKE_HL_USER,
  handleFakeHyperliquidRequest,
} from "../../../testing/fakeHyperliquid";
import { createHyperliquidReaders } from "../infrastructure/hlReaders";
import { HlReadService } from "./HlReadService";

const OWNER = FAKE_HL_USER as Address;
const AS_OF = new Date(FAKE_HL_NOW).toISOString();
const NONCE = "test-nonce";

let reads: Array<{ type: string; network: string }>;
let bodies: Array<Record<string, unknown>>;
let overrides: Record<string, unknown>;

function service(network: ToolNetwork): HlReadService {
  const config = new NetworkConfig(null);
  config.lockNetwork(network);
  return new HlReadService(
    // 裸 HttpTransport（同 apps/bot）：kernel 的 SharedInfoTransport 有进程级复用窗口，会跨用例吞掉读。
    createHyperliquidReaders(createInfoClientOver(config, (inner) => inner)),
    { now: () => FAKE_HL_NOW, nonce: () => NONCE },
  );
}

beforeEach(() => {
  reads = [];
  bodies = [];
  overrides = {};
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const body = (await request.clone().json()) as Record<string, unknown>;
    bodies.push(body);
    const type = typeof body["type"] === "string" ? body["type"] : "?";
    if (type in overrides) {
      reads.push({ type, network: request.url.includes("testnet") ? "testnet" : "mainnet" });
      return Response.json(overrides[type]);
    }
    const response = await handleFakeHyperliquidRequest(request, (t, network) =>
      reads.push({ type: t, network }),
    );
    return response ?? new Response("unexpected host", { status: 599 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("hl__get_candles（candleSnapshot）", () => {
  it("perp：OHLCV 保留 HL 原值，区间涨跌 / 高低由 domain 摘要给出；读传入网络；出 hl.candles 卡、不污染", async () => {
    const result = await service("testnet").run(
      "hl__get_candles",
      { coin: "btc", interval: "1h", limit: 2 },
      { owner: OWNER, network: "testnet" },
    );
    expect(result).toMatchObject({ taintSources: [], errorCode: null });
    const out = result.output as Record<string, unknown> & {
      candles: Array<Record<string, unknown>>;
    };
    expect(out).toMatchObject({
      asOf: AS_OF,
      connector: "hl",
      network: "testnet",
      marketType: "perp",
      coin: "BTC",
      base: null,
      quote: null,
      interval: "1h",
      periodChangePct: "1.5230",
      periodHighPx: "82100",
      periodLowPx: "80400",
    });
    expect(out.candles).toHaveLength(2);
    expect(out.candles[0]).toMatchObject({ open: "80500", close: "81900", trades: 5100 });
    expect(out["cards"]).toEqual([
      {
        kind: "hl.candles",
        network: "testnet",
        marketType: "perp",
        coin: "BTC",
        base: null,
        quote: null,
        interval: "1h",
        closes: out.candles.map((candle) => candle["close"]),
        periodChangePct: "1.5230",
        periodHighPx: "82100",
        periodLowPx: "80400",
      },
    ]);
    expect(new Set(reads.map((read) => read.network))).toEqual(new Set(["testnet"]));
    const request = bodies.find((body) => body["type"] === "candleSnapshot")?.["req"];
    // 右沿对齐到当前 1h K 线开盘；左沿多留一个周期再截到 limit。
    const end = FAKE_HL_NOW - (FAKE_HL_NOW % 3_600_000);
    expect(request).toEqual({
      coin: "BTC",
      interval: "1h",
      startTime: end - 2 * 3_600_000,
      endTime: end,
    });
  });

  it("spot：按 universe name 读（HYPE → @107），卡片带 base / quote", async () => {
    const result = await service("mainnet").run(
      "hl__get_candles",
      { coin: "HYPE", marketType: "spot", interval: "1d", limit: 3 },
      { owner: OWNER, network: "mainnet" },
    );
    const out = result.output as Record<string, unknown>;
    expect(out).toMatchObject({ marketType: "spot", coin: "@107", base: "HYPE", quote: "USDC" });
    expect(bodies.find((body) => body["type"] === "candleSnapshot")?.["req"]).toMatchObject({
      coin: "@107",
      interval: "1d",
    });
    expect((out["cards"] as Array<Record<string, unknown>>)[0]).toMatchObject({
      kind: "hl.candles",
      marketType: "spot",
      coin: "@107",
      base: "HYPE",
      quote: "USDC",
    });
  });

  it("请求体在同一根 K 线内不变（市场级读按请求体做 colo 缓存键）；1w 窗口右沿按天对齐", async () => {
    const perp = { coin: "BTC", interval: "1h", limit: 3 } as const;
    let now = FAKE_HL_NOW;
    const config = new NetworkConfig(null);
    config.lockNetwork("mainnet");
    const reader = new HlReadService(
      createHyperliquidReaders(createInfoClientOver(config, (inner) => inner)),
      { now: () => now },
    );
    const context = { owner: OWNER, network: "mainnet" } as const;
    await reader.run("hl__get_candles", perp, context);
    now += 1_000;
    await reader.run("hl__get_candles", perp, context);
    await reader.run("hl__get_candles", { coin: "BTC", interval: "1w", limit: 4 }, context);
    const candleBodies = bodies.filter((body) => body["type"] === "candleSnapshot");
    expect(candleBodies[0]).toEqual(candleBodies[1]);
    const day = 86_400_000;
    const end = now - (now % day);
    expect(candleBodies[2]?.["req"]).toEqual({
      coin: "BTC",
      interval: "1w",
      startTime: end - 4 * 7 * day,
      endTime: end,
    });
  });

  it("每次 ≤ 200 根、interval 只收 HL 的 14 档、找不到的市场 → 结构化失败", async () => {
    const context = { owner: OWNER, network: "mainnet" } as const;
    const tooMany = await service("mainnet").run(
      "hl__get_candles",
      { coin: "BTC", interval: "1m", limit: 201 },
      context,
    );
    expect(tooMany.errorCode).toBe("invalid_input");
    const badInterval = await service("mainnet").run(
      "hl__get_candles",
      { coin: "BTC", interval: "2d" },
      context,
    );
    expect(badInterval.errorCode).toBe("invalid_input");
    const unknown = await service("mainnet").run(
      "hl__get_candles",
      { coin: "NOPE", interval: "1h" },
      context,
    );
    expect(unknown).toMatchObject({
      errorCode: "unknown_instrument",
      output: { error: "unknown_instrument" },
    });
    expect(reads.map((read) => read.type)).not.toContain("candleSnapshot");
  });
});

describe("hl__get_portfolio_performance（portfolio）", () => {
  it("区间摘要与 Portfolio 页同一份公式；读传入网络；出 hl.performance 卡、不污染", async () => {
    const result = await service("testnet").run(
      "hl__get_portfolio_performance",
      { range: "day" },
      { owner: OWNER, network: "testnet" },
    );
    expect(result).toMatchObject({ taintSources: [], errorCode: null });
    const figures = {
      range: "day",
      accountValueUsd: "100.25",
      pnlUsd: "1.00",
      pnlChangePct: "1.0000",
      maxDrawdownPct: expect.stringMatching(/^\d+\.\d{4}$/) as unknown,
      volumeUsd: "150.50",
    };
    expect(result.output).toEqual({
      asOf: AS_OF,
      connector: "hl",
      network: "testnet",
      ...figures,
      accountValueChangeUsd: "0.25",
      accountValueChangePct: "0.2500",
      cards: [{ kind: "hl.performance", network: "testnet", ...figures }],
    });
    expect(reads).toEqual([{ type: "portfolio", network: "testnet" }]);
  });

  it("缺省 month；allTime 从零起步时盈亏百分比为 null（不印 0）", async () => {
    const context = { owner: OWNER, network: "mainnet" } as const;
    const month = await service("mainnet").run("hl__get_portfolio_performance", {}, context);
    expect(month.output).toMatchObject({ range: "month", accountValueUsd: "100.25" });
    const allTime = await service("mainnet").run(
      "hl__get_portfolio_performance",
      { range: "allTime" },
      context,
    );
    expect(allTime.output).toMatchObject({
      range: "allTime",
      pnlUsd: "5.25",
      pnlChangePct: null,
      volumeUsd: "1200.00",
    });
  });

  it("HL 没给该区间 → connector_unavailable；未知区间 → invalid_input", async () => {
    overrides["portfolio"] = [];
    const context = { owner: OWNER, network: "mainnet" } as const;
    const missing = await service("mainnet").run(
      "hl__get_portfolio_performance",
      { range: "week" },
      context,
    );
    expect(missing.errorCode).toBe("connector_unavailable");
    const bad = await service("mainnet").run(
      "hl__get_portfolio_performance",
      { range: "year" },
      context,
    );
    expect(bad.errorCode).toBe("invalid_input");
  });
});
