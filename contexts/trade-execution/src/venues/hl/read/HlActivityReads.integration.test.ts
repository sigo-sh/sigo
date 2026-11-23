// `hl__get_orders` / `hl__get_trade_history`（SIGLA-1823）× 主缝：真 domain + application + perps / spot `/server` 门的
// repository + SDK InfoClient，替身只换出站 fetch（`@sigla/bot/testing` 的预录响应）。断言外部可观察的输出（外壳 + 十进制串
// 逐字 + 卡片）；数值手算写在用例旁。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createInfoClientOver, NetworkConfig, type Address } from "@sigla/shared-kernel/server";

import {
  FAKE_HL_NOW,
  FAKE_HL_USER,
  handleFakeHyperliquidRequest,
} from "../../../testing/fakeHyperliquid";
import { createHyperliquidReaders } from "../infrastructure/hlReaders";
import { HlReadService } from "./HlReadService";

const OWNER = FAKE_HL_USER as Address;
const CONTEXT = { owner: OWNER, network: "testnet" } as const;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const iso = (time: number) => new Date(time).toISOString();

let bodies: Array<Record<string, unknown>>;
let overrides: Record<string, unknown>;

function service(): HlReadService {
  const config = new NetworkConfig(null);
  config.lockNetwork("testnet");
  return new HlReadService(
    createHyperliquidReaders(createInfoClientOver(config, (inner) => inner)),
    { now: () => FAKE_HL_NOW, nonce: () => "test-nonce" },
  );
}

async function run(tool: "hl__get_orders" | "hl__get_trade_history", input: unknown) {
  const result = await service().run(tool, input, CONTEXT);
  return { ...result, out: result.output as Record<string, unknown> };
}

beforeEach(() => {
  bodies = [];
  overrides = {};
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const body = (await request.clone().json()) as Record<string, unknown>;
    bodies.push(body);
    const type = typeof body["type"] === "string" ? body["type"] : "?";
    if (type in overrides) return Response.json(overrides[type]);
    const response = await handleFakeHyperliquidRequest(request);
    return response ?? new Response("unexpected host", { status: 599 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("hl__get_orders · open（挂单 + 运行中 TWAP）", () => {
  it("perp 主 DEX + spot 挂单新在前（HIP-3 不在内）；触发价 / TP-SL 子单 / cloid 照 HL；spot 带 base / quote", async () => {
    const { out, taintSources, errorCode } = await run("hl__get_orders", {});
    expect(errorCode).toBeNull();
    expect(taintSources).toEqual([]);
    expect(out).toMatchObject({
      connector: "hl",
      network: "testnet",
      status: "open",
      lookup: null,
    });
    expect(out).not.toHaveProperty("truncated");
    const orders = out["orders"] as Array<Record<string, unknown>>;
    expect(orders.map((order) => [order["marketType"], order["coin"], order["oid"]])).toEqual([
      ["spot", "@107", 4214],
      ["perp", "ETH", 4212],
      ["perp", "BTC", 4211],
    ]);
    expect(orders[0]).toMatchObject({
      base: "HYPE",
      quote: "USDC",
      cloid: "0xbe270000000000000000000000001823",
      side: "buy",
      tif: "Alo",
      limitPx: "38",
      triggerPx: null,
      triggerCondition: null,
      status: "open",
      statusAt: iso(FAKE_HL_NOW - 2 * HOUR),
      tpsl: [],
    });
    expect(orders[1]).toMatchObject({
      base: null,
      orderType: "Stop Market",
      tif: null,
      triggerPx: "48000",
      triggerCondition: "Price below 48000",
      reduceOnly: true,
      isPositionTpsl: true,
    });
    expect(orders[2]).toMatchObject({
      cloid: null,
      tpsl: [
        {
          orderType: "Stop Market",
          triggerCondition: "Price below 76000",
          triggerPx: "76000",
          limitPx: "68400",
          size: "0.00085",
        },
      ],
    });
  });

  it("运行中 TWAP 由 twapHistory 最新事件推出（已终止的 71 不在内），进度 = 子单成交累加", async () => {
    const { out } = await run("hl__get_orders", {});
    expect(out["twaps"]).toEqual([
      {
        marketType: "perp",
        coin: "BTC",
        base: null,
        quote: null,
        twapId: 70,
        side: "buy",
        size: "0.01",
        // 子单 0.001 @ 81000 + 0.001 @ 81200 → 0.002、均价 81100。
        executedSize: "0.002",
        averagePx: "81100",
        minutes: 30,
        randomize: false,
        reduceOnly: false,
        startedAt: iso(FAKE_HL_NOW - 10 * MINUTE),
        endsAt: iso(FAKE_HL_NOW + 20 * MINUTE),
        status: "activated",
      },
      expect.objectContaining({
        marketType: "spot",
        coin: "@107",
        base: "HYPE",
        quote: "USDC",
        twapId: 72,
        executedSize: "0.5",
        averagePx: "40.2",
        minutes: 120,
      }),
    ]);
    expect(out["cards"]).toEqual([
      {
        kind: "hl.orders",
        network: "testnet",
        status: "open",
        orders: [
          {
            marketType: "spot",
            coin: "@107",
            base: "HYPE",
            quote: "USDC",
            oid: 4214,
            side: "buy",
            orderType: "Limit",
            size: "2",
            px: "38",
            status: "open",
          },
          expect.objectContaining({ coin: "ETH", oid: 4212, px: "48000" }),
          expect.objectContaining({ coin: "BTC", oid: 4211, px: "90000" }),
        ],
        totalOrders: 3,
        twaps: [
          {
            marketType: "perp",
            coin: "BTC",
            base: null,
            quote: null,
            twapId: 70,
            side: "buy",
            size: "0.01",
            executedSize: "0.002",
            minutes: 30,
          },
          expect.objectContaining({ coin: "@107", twapId: 72 }),
        ],
      },
    ]);
  });

  it("marketType / coin 收窄范围；不给 marketType 时 coin 两侧都试；超 limit 显式 truncated", async () => {
    const perpOnly = await run("hl__get_orders", { marketType: "perp" });
    expect((perpOnly.out["orders"] as unknown[]).length).toBe(2);
    expect((perpOnly.out["twaps"] as Array<{ coin: string }>).map((t) => t.coin)).toEqual(["BTC"]);
    // perp 侧不读 spot 拓扑与 spot 挂单之外的东西：spot 拓扑只在含 spot 时读。
    expect(bodies.some((body) => body["type"] === "spotMetaAndAssetCtxs")).toBe(false);

    const hype = await run("hl__get_orders", { coin: "HYPE" });
    expect((hype.out["orders"] as Array<{ coin: string }>).map((o) => o.coin)).toEqual(["@107"]);

    const limited = await run("hl__get_orders", { limit: 1 });
    expect(limited.out["truncated"]).toEqual({ shown: 1, total: 3 });
    expect((limited.out["cards"] as Array<{ totalOrders: number }>)[0]!.totalOrders).toBe(3);
  });

  it("coin 两侧都解析不出 → unknown_instrument；oid 与 cloid 同给 → invalid_input", async () => {
    expect((await run("hl__get_orders", { coin: "NOPE" })).errorCode).toBe("unknown_instrument");
    const both = await run("hl__get_orders", {
      oid: 1,
      cloid: "0x8f3a5c0e2b7d4a1f9e6c3b0a5d2f4211",
    });
    expect(both.errorCode).toBe("invalid_input");
    // 数值 ≤ 2^53 的 cloid：SDK 会把它当 oid 数字发出（查到别的单），宁可拒绝也不答错。
    const low = await run("hl__get_orders", { cloid: "0x00000000000000000000000000004211" });
    expect(low.errorCode).toBe("invalid_input");
    expect(bodies.some((body) => body["type"] === "orderStatus")).toBe(false);
    expect((await run("hl__get_orders", { cloid: "0x12" })).errorCode).toBe("invalid_input");
  });
});

describe("hl__get_orders · history / 单查", () => {
  it("history：每个 oid 只留最新状态事件、新在前；HIP-3 不在内", async () => {
    const { out } = await run("hl__get_orders", { status: "history" });
    expect(out["twaps"]).toBeNull();
    expect(
      (out["orders"] as Array<Record<string, unknown>>).map((order) => [
        order["coin"],
        order["oid"],
        order["status"],
        order["statusAt"],
      ]),
    ).toEqual([
      ["@107", 4101, "canceled", iso(FAKE_HL_NOW - 3 * HOUR)],
      ["ETH", 4100, "filled", iso(FAKE_HL_NOW - 5 * HOUR)],
    ]);
  });

  it("按 cloid 单查（后续写管线回读依赖它）：HL orderStatus 的 oid 字段带 cloid，命中回该单与状态，不受范围参数收窄", async () => {
    const cloid = "0x8f3a5c0e2b7d4a1f9e6c3b0a5d2f4211";
    // id 本身无歧义：status / marketType / coin 不收窄单查（给了 spot + HYPE 照样找到 BTC perp 单）。
    const { out, errorCode } = await run("hl__get_orders", {
      cloid,
      status: "history",
      marketType: "spot",
      coin: "HYPE",
    });
    expect(errorCode).toBeNull();
    expect(out["status"]).toBe("lookup");
    expect(out["lookup"]).toEqual({ oid: null, cloid, found: true });
    expect(out["orders"]).toEqual([
      expect.objectContaining({
        marketType: "perp",
        coin: "BTC",
        oid: 4211,
        cloid,
        status: "open",
      }),
    ]);
    expect(bodies.filter((body) => body["type"] === "orderStatus")).toContainEqual({
      type: "orderStatus",
      user: FAKE_HL_USER,
      oid: cloid,
    });
  });

  it("按 oid 单查未命中（unknownOid）→ found: false、空列表，不是错误", async () => {
    overrides["orderStatus"] = { status: "unknownOid" };
    const { out, errorCode } = await run("hl__get_orders", { oid: 999 });
    expect(errorCode).toBeNull();
    expect(out["lookup"]).toEqual({ oid: 999, cloid: null, found: false });
    expect(out["orders"]).toEqual([]);
  });
});

describe("hl__get_trade_history", () => {
  it("perp 按币聚合（USD 2 位）含资金费与 TWAP 子单；spot 按 pair 聚合（quote 计价、手续费分币种）", async () => {
    const { out, taintSources } = await run("hl__get_trade_history", { days: 7 });
    expect(taintSources).toEqual([]);
    expect(out).toMatchObject({
      from: iso(FAKE_HL_NOW - 7 * 24 * HOUR),
      to: iso(FAKE_HL_NOW),
      marketType: null,
      fills: null,
    });
    expect(out["perp"]).toEqual([
      {
        coin: "BTC",
        buys: 3,
        sells: 1,
        fills: 4,
        // 800.005 + 810 + 81 + 81.2（两笔 TWAP 子单）= 1772.205
        volumeUsd: "1772.21",
        realizedPnlUsd: "10.00",
        feesUsd: "0.63",
        fundingUsd: "-0.10",
        // 9.995 − 0.63 − 0.10 = 9.265
        netPnlUsd: "9.27",
        twapFills: 2,
      },
      {
        coin: "ETH",
        buys: 1,
        sells: 1,
        fills: 2,
        // 1200.05 + 240（TWAP 71 子单）
        volumeUsd: "1440.05",
        realizedPnlUsd: "-3.20",
        feesUsd: "0.09",
        fundingUsd: "0.00",
        netPnlUsd: "-3.29",
        twapFills: 1,
      },
      {
        coin: "SOL",
        buys: 0,
        sells: 0,
        fills: 0,
        volumeUsd: "0.00",
        realizedPnlUsd: "0.00",
        feesUsd: "0.00",
        fundingUsd: "0.50",
        netPnlUsd: "0.50",
        twapFills: 0,
      },
    ]);
    expect(out["perpTotals"]).toEqual({
      fills: 6,
      volumeUsd: "3212.26",
      realizedPnlUsd: "6.80",
      feesUsd: "0.72",
      fundingUsd: "0.40",
      netPnlUsd: "6.48",
    });
    expect(out["spot"]).toEqual([
      {
        coin: "@107",
        base: "HYPE",
        quote: "USDC",
        buys: 2,
        sells: 0,
        fills: 2,
        boughtSize: "1.5",
        soldSize: "0",
        // 40 × 1 + 40.2 × 0.5
        boughtNotional: "60.10",
        soldNotional: "0.00",
        volume: "60.10",
        fees: [
          { asset: "HYPE", amount: "0.005" },
          { asset: "USDC", amount: "0.01" },
        ],
        twapFills: 1,
      },
    ]);
    expect(out["cards"]).toEqual([
      {
        kind: "hl.fills",
        network: "testnet",
        days: 7,
        perp: [
          { coin: "BTC", fills: 4, volumeUsd: "1772.21", netPnlUsd: "9.27" },
          { coin: "ETH", fills: 2, volumeUsd: "1440.05", netPnlUsd: "-3.29" },
          { coin: "SOL", fills: 0, volumeUsd: "0.00", netPnlUsd: "0.50" },
        ],
        spot: [{ coin: "@107", base: "HYPE", quote: "USDC", fills: 2, volume: "60.10" }],
        perpNetPnlUsd: "6.48",
      },
    ]);
    // 全走 REST：成交按时间窗续页读 + TWAP 子单 + 资金费，不碰 WS 快照。
    const types = new Set(bodies.map((body) => body["type"]));
    expect(types).toEqual(
      new Set(["userFillsByTime", "userTwapSliceFills", "userFunding", "spotMetaAndAssetCtxs"]),
    );
  });

  it('detail: "fills" 出逐笔（新在前），TWAP 子单带 twapId；超 limit 显式 truncated', async () => {
    const { out } = await run("hl__get_trade_history", { days: 7, detail: "fills", limit: 3 });
    expect(out["truncated"]).toEqual({ shown: 3, total: 8 });
    expect(out["fills"]).toEqual([
      {
        time: iso(FAKE_HL_NOW - 2 * MINUTE),
        marketType: "perp",
        coin: "BTC",
        base: null,
        quote: null,
        side: "buy",
        dir: "Open Long",
        px: "81200",
        size: "0.001",
        fee: "0.03",
        feeAsset: "USDC",
        closedPnl: "0",
        crossed: true,
        oid: 9102,
        tid: 9102,
        twapId: 70,
      },
      expect.objectContaining({ coin: "BTC", tid: 9101, twapId: 70 }),
      {
        time: iso(FAKE_HL_NOW - HOUR),
        marketType: "spot",
        coin: "@107",
        base: "HYPE",
        quote: "USDC",
        side: "buy",
        dir: null,
        px: "40.2",
        size: "0.5",
        fee: "0.005",
        feeAsset: "HYPE",
        closedPnl: null,
        crossed: null,
        oid: 9104,
        tid: 9104,
        twapId: 72,
      },
    ]);
  });

  it("只看 spot：perp 不读、perpTotals 为 null；窗口上限 30 天", async () => {
    const { out } = await run("hl__get_trade_history", { marketType: "spot" });
    expect(out["perp"]).toEqual([]);
    expect(out["perpTotals"]).toBeNull();
    expect(bodies.some((body) => body["type"] === "userFunding")).toBe(false);
    expect((await run("hl__get_trade_history", { days: 31 })).errorCode).toBe("invalid_input");
  });
});
