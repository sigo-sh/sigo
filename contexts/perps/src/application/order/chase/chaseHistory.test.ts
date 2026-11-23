import { describe, expect, it } from "vitest";

import { encodeChaseCloid } from "../../../domain/calculators/chaseCloid";
import { Fill } from "../../../domain/entities/Fill";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { mergeChaseSessions, rebuildChaseHistory } from "./chaseHistory";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function fill(input: {
  readonly cloid?: `0x${string}`;
  readonly tid: number;
  readonly size: string;
  readonly price: string;
  readonly timestamp: number;
}) {
  return new Fill({
    oid: input.tid,
    ...(input.cloid ? { cloid: input.cloid } : {}),
    tid: input.tid,
    coin: "BTC",
    side: "sell",
    price: input.price,
    size: input.size,
    timestamp: input.timestamp,
    fee: "0",
    closedPnl: "0",
    hash: "0x1",
  });
}

describe("rebuildChaseHistory", () => {
  it("同 chaseId 多腿 fills 聚合总量、成交量、VWAP 与起止时间", () => {
    const startedAt = 1_787_000_123_000;
    const meta = {
      startedAt,
      nonce: 9,
      totalSize: "0.5",
      szDecimals: 3,
      reduceOnly: true,
    } as const;
    const result = rebuildChaseHistory(
      [
        fill({
          cloid: encodeChaseCloid({ ...meta, legIndex: 0 }),
          tid: 1,
          size: "0.2",
          price: "50000",
          timestamp: startedAt + 2_000,
        }),
        fill({
          cloid: encodeChaseCloid({ ...meta, legIndex: 1 }),
          tid: 2,
          size: "0.3",
          price: "51000",
          timestamp: startedAt + 5_000,
        }),
      ],
      (coin) => (coin === "BTC" ? market : undefined),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      chaseId: "chase-6a83753b-000009",
      market,
      side: "sell",
      totalSize: "0.5",
      remainingSize: "0",
      filledNotional: "25300",
      reduceOnly: true,
      createdAt: startedAt,
      endedAt: startedAt + 5_000,
      status: "completed",
    });
  });

  it("忽略普通 cloid，部分成交重建为已终止", () => {
    const chase = encodeChaseCloid({
      startedAt: 1_787_000_100_000,
      nonce: 10,
      totalSize: "1",
      szDecimals: 3,
      reduceOnly: false,
      legIndex: 0,
    });
    const result = rebuildChaseHistory(
      [
        fill({
          cloid: chase,
          tid: 1,
          size: "0.25",
          price: "50000",
          timestamp: 1_787_000_101_000,
        }),
        fill({
          cloid: "0x0123456789abcdef0123456789abcdef",
          tid: 2,
          size: "1",
          price: "1",
          timestamp: 200,
        }),
      ],
      () => market,
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ remainingSize: "0.75", status: "stopped" });
    expect(result[0]?.endedAt).toBeUndefined();
  });

  it("按 tid 去重并忽略同 chaseId 的冲突元数据", () => {
    const startedAt = 1_787_000_123_000;
    const meta = {
      startedAt,
      nonce: 11,
      totalSize: "1",
      szDecimals: 3,
      reduceOnly: false,
    } as const;
    const first = fill({
      cloid: encodeChaseCloid({ ...meta, legIndex: 0 }),
      tid: 1,
      size: "0.25",
      price: "50000",
      timestamp: startedAt + 1_000,
    });
    const result = rebuildChaseHistory(
      [
        first,
        first,
        fill({
          cloid: encodeChaseCloid({ ...meta, totalSize: "2", legIndex: 1 }),
          tid: 2,
          size: "0.5",
          price: "60000",
          timestamp: startedAt + 2_000,
        }),
      ],
      () => market,
    );
    expect(result[0]).toMatchObject({
      remainingSize: "0.75",
      filledNotional: "12500",
    });
    expect(result[0]?.endedAt).toBeUndefined();
  });

  it("超额成交将剩余量夹为零并标记完成", () => {
    const cloid = encodeChaseCloid({
      startedAt: 1_787_000_100_000,
      nonce: 12,
      totalSize: "0.5",
      szDecimals: 3,
      reduceOnly: false,
      legIndex: 0,
    });
    const result = rebuildChaseHistory(
      [
        fill({
          cloid,
          tid: 1,
          size: "0.6",
          price: "50000",
          timestamp: 1_787_000_101_000,
        }),
      ],
      () => market,
    );
    expect(result[0]).toMatchObject({ remainingSize: "0", status: "completed" });
  });

  it("同 chaseId 的内存会话覆盖 fills 重建项，不重复计数", () => {
    const rebuilt = [
      { chaseId: "chase-a", createdAt: 1 },
      { chaseId: "chase-b", createdAt: 2 },
    ] as never;
    const runtime = [{ chaseId: "chase-a", createdAt: 3, status: "active" }] as never;
    expect(mergeChaseSessions(runtime, rebuilt)).toEqual([
      { chaseId: "chase-a", createdAt: 3, status: "active" },
      { chaseId: "chase-b", createdAt: 2 },
    ]);
  });
});
