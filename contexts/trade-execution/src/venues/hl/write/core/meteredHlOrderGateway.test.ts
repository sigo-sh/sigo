import { describe, expect, it } from "vitest";

import { FakeHl } from "../../../../testing/fakeHl";
import type { HlOrderGateway } from "./hlOrderPorts";
import { meteredHlOrderGateway, type HlExchangeRequest } from "./meteredHlOrderGateway";

// `/exchange` 计入 `hl_request`（SIGLA-2041，spec §12 第 8 条）：每个真打到 HL 的 L1 action 记一条，权重按官方
// `1 + floor(batch_length / 40)`（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）。

const account = {} as Parameters<HlOrderGateway["place"]>[0]["account"];
const leg = {
  isBuy: true,
  px: "100000",
  sz: "0.001",
  reduceOnly: false,
  type: { limit: { tif: "Ioc" as const } },
};

function metered(inner: HlOrderGateway) {
  const recorded: HlExchangeRequest[] = [];
  const gateway = meteredHlOrderGateway(inner, async () => ({
    record: (request) => recorded.push(request),
  }));
  return { gateway, recorded };
}

describe("meteredHlOrderGateway", () => {
  it("下单：一个 action 记一条，单笔权重 1，结果原样透传", async () => {
    const hl = new FakeHl();
    const { gateway, recorded } = metered(hl);

    const outcome = await gateway.place({
      account,
      network: "testnet",
      wire: { asset: 0, legs: [leg], grouping: "na" },
      cloid: "0x80000000000000000000000000000001",
      nonce: 1,
    });

    expect(outcome).toMatchObject({ kind: "statuses" });
    expect(recorded).toEqual([{ endpoint: "exchange:order", weight: 1, status: 200 }]);
  });

  it("批量：权重 = 1 + floor(笔数 / 40)", async () => {
    const hl = new FakeHl();
    hl.nextBatch = Array.from({ length: 80 }, () => "rest" as const);
    const { gateway, recorded } = metered(hl);

    await gateway.placeOrders({
      account,
      network: "testnet",
      orders: Array.from({ length: 80 }, (_, index) => ({
        asset: 0,
        leg,
        cloid: `0x8${String(index).padStart(31, "0")}` as `0x${string}`,
      })),
      nonce: 1,
    });

    expect(recorded).toEqual([{ endpoint: "exchange:order", weight: 3, status: 200 }]);
  });

  it("确定没发出去不记；结果不明记 status 0；HL 限流（429）记 429", async () => {
    const outcomes: Awaited<ReturnType<HlOrderGateway["cancel"]>>[] = [
      { kind: "not_sent" },
      { kind: "unknown" },
      { kind: "rejected", message: "429 Too Many Requests - null" },
    ];
    const inner = { cancel: async () => outcomes.shift()! } as unknown as HlOrderGateway;
    const { gateway, recorded } = metered(inner);
    const input = {
      account,
      network: "testnet" as const,
      cancels: [{ asset: 0, oid: 1 }],
      nonce: 1,
    };

    await gateway.cancel(input);
    await gateway.cancel(input);
    await gateway.cancel(input);

    expect(recorded).toEqual([
      { endpoint: "exchange:cancel", weight: 1, status: 0 },
      { endpoint: "exchange:cancel", weight: 1, status: 429 },
    ]);
  });

  it("每种 action 各记自己的 endpoint", async () => {
    const hl = new FakeHl();
    hl.positions.set("BTC", "0.01");
    const { gateway, recorded } = metered(hl);

    await gateway.trailingStop({
      account,
      network: "testnet",
      wire: {
        asset: 0,
        isBuy: false,
        sz: "0.01",
        reduceOnly: true,
        retracement: { px: "100" },
        activationPx: null,
      },
      nonce: 1,
    });
    await gateway.updateLeverage({
      account,
      network: "testnet",
      asset: 0,
      isCross: false,
      leverage: 3,
      nonce: 2,
    });

    expect(recorded.map((request) => request.endpoint)).toEqual([
      "exchange:trailingStop",
      "exchange:updateLeverage",
    ]);
  });
});
