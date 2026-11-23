import { describe, expect, it } from "vitest";

import type { Cloid } from "@sigla/shared-kernel";

import { decodeChaseCloid, encodeChaseCloid } from "./chaseCloid";

/** v1（legacy，5 分钟桶）cloid 手工打包，供回归兼容测试——encode 已不再产出该版本。 */
function packLegacyCloid(input: {
  readonly relativeStartBucket: number;
  readonly nonce: number;
  readonly totalLots: bigint;
  readonly reduceOnly: boolean;
  readonly legIndex: number;
}): Cloid {
  const MAGIC_V1 = 0xc7315en;
  const packed =
    (MAGIC_V1 << 104n) |
    (BigInt(input.relativeStartBucket) << 81n) |
    (BigInt(input.nonce) << 60n) |
    (input.totalLots << 20n) |
    (BigInt(input.reduceOnly ? 1 : 0) << 19n) |
    BigInt(input.legIndex);
  return `0x${packed.toString(16).padStart(32, "0")}` as Cloid;
}

describe("Chase cloid codec", () => {
  it("保持 128-bit cloid 格式并无损往返重建元数据（v2 秒级精度）", () => {
    const cloid = encodeChaseCloid({
      startedAt: 1_787_000_123_456,
      nonce: 0x6dab,
      totalSize: "12.345",
      szDecimals: 3,
      reduceOnly: true,
      legIndex: 42,
    });
    expect(cloid).toMatch(/^0x[0-9a-f]{32}$/);
    expect(decodeChaseCloid(cloid, 1_787_000_123_456)).toEqual({
      chaseId: "chase-6a83753b-006dab",
      startedAt: 1_787_000_123_000,
      totalLots: "12345",
      reduceOnly: true,
      legIndex: 42,
    });
  });

  it("普通、错误 magic 与越界 cloid 安全返回 null", () => {
    expect(decodeChaseCloid("0x0123456789abcdef0123456789abcdef" as Cloid, Date.now())).toBeNull();
    expect(decodeChaseCloid("0xnot-a-cloid" as Cloid, Date.now())).toBeNull();
  });

  it("v1 legacy cloid（5 分钟桶）仍可解码，起止时间落在桶精度", () => {
    const relativeStartBucket = 100; // CHASE_EPOCH_MS + 100 * 5min
    const cloid = packLegacyCloid({
      relativeStartBucket,
      nonce: 0x1fffff,
      totalLots: 12345n,
      reduceOnly: true,
      legIndex: 42,
    });
    const expectedStartedAt = Date.UTC(2026, 0, 1) + relativeStartBucket * 5 * 60_000;
    expect(decodeChaseCloid(cloid, expectedStartedAt + 1_000)).toEqual({
      chaseId: "chase-0059e324-1fffff",
      startedAt: expectedStartedAt,
      totalLots: "12345",
      reduceOnly: true,
      legIndex: 42,
    });
  });

  it("不同腿序号保持唯一，非法精度或超出 40-bit lot 拒绝编码", () => {
    const base = {
      startedAt: 1_787_000_100_000,
      nonce: 7,
      totalSize: "1.25",
      szDecimals: 2,
      reduceOnly: false,
    } as const;
    expect(encodeChaseCloid({ ...base, legIndex: 0 })).not.toBe(
      encodeChaseCloid({ ...base, legIndex: 1 }),
    );
    expect(() => encodeChaseCloid({ ...base, totalSize: "1.251", legIndex: 0 })).toThrow();
    expect(() =>
      encodeChaseCloid({ ...base, totalSize: "1099511627776", szDecimals: 0, legIndex: 0 }),
    ).toThrow();
  });

  it("残留腿在 23 天后成交仍恢复原启动秒", () => {
    const startedAt = 1_787_000_100_000;
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 8,
      totalSize: "1",
      szDecimals: 0,
      reduceOnly: false,
      legIndex: 0,
    });
    expect(decodeChaseCloid(cloid, startedAt + 23 * 24 * 60 * 60_000)).toMatchObject({ startedAt });
    expect(decodeChaseCloid(cloid, startedAt - 1)).toBeNull();
  });

  it.each([Date.UTC(2026, 0, 1), Date.UTC(2026, 0, 1) + 0x1fffffff * 1_000])(
    "启动时间边界 %s 可无损往返（29-bit 秒级上限）",
    (startedAt) => {
      const cloid = encodeChaseCloid({
        startedAt,
        nonce: 0x7fff,
        totalSize: "0.000000000000001",
        szDecimals: 15,
        reduceOnly: false,
        legIndex: 0x7ffff,
      });
      expect(decodeChaseCloid(cloid, startedAt)).toMatchObject({ startedAt });
    },
  );

  it.each([
    { field: "startedAt", value: Date.UTC(2026, 0, 1) - 1 },
    {
      field: "startedAt",
      value: Date.UTC(2026, 0, 1) + (0x1fffffff + 1) * 1_000,
    },
    { field: "startedAt", value: Number.POSITIVE_INFINITY },
    { field: "nonce", value: -1 },
    { field: "nonce", value: 0x8000 },
    { field: "szDecimals", value: -1 },
    { field: "szDecimals", value: 16 },
    { field: "legIndex", value: -1 },
    { field: "legIndex", value: 0x80000 },
  ] as const)("拒绝 $field 越界值 $value", ({ field, value }) => {
    const input = {
      startedAt: 1_787_000_100_000,
      nonce: 7,
      totalSize: "1",
      szDecimals: 0,
      reduceOnly: false,
      legIndex: 0,
      [field]: value,
    };
    expect(() => encodeChaseCloid(input)).toThrow(RangeError);
  });
});
