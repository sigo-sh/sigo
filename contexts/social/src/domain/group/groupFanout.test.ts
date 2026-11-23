import { describe, expect, it } from "vitest";

import {
  assignGroupFanoutShard,
  GROUP_FANOUT_MAX_SHARDS,
  GROUP_FANOUT_SHARD_CAPACITY,
  groupBatchFlushDelay,
  groupFanoutShardCount,
} from "./groupFanout";

describe("分片数 K = clamp(ceil(在线 / 1000), 1, 64)", () => {
  const cases: readonly [number, number][] = [
    [0, 1],
    [1, 1],
    [1000, 1],
    [1001, 2],
    [9_999, 10],
    [10_000, 10],
    [64_000, 64],
    [64_001, 64],
    [1_000_000, 64],
  ];
  it.each(cases)("在线 %i → %i 个分片", (online, shards) => {
    expect(groupFanoutShardCount(online)).toBe(shards);
  });

  it("单分片容量可调（测试把它压到 1，两条连接就分到两个分片）", () => {
    expect(groupFanoutShardCount(2, 1)).toBe(2);
    expect(groupFanoutShardCount(500, 1)).toBe(GROUP_FANOUT_MAX_SHARDS);
    expect(GROUP_FANOUT_SHARD_CAPACITY).toBe(1000);
  });
});

describe("新连接分到 [0, K) 里最空的分片（同空取低编号）", () => {
  const cases: readonly [string, readonly number[], number, number][] = [
    ["冷群", [], 1, 0],
    ["单分片", [999], 1, 0],
    ["扩容：新分片最空，新连接去新分片", [1000], 2, 1],
    ["扩容：已有连接不迁移，补齐到持平", [1000, 400, 0], 3, 2],
    ["同空取低编号", [3, 1, 1], 3, 1],
    ["缩容：高编号分片不再分配，让它自然排空", [800, 0, 5], 2, 1],
    ["缩容到 1：只分 0 号，哪怕 1 号更空", [10, 2], 1, 0],
  ];
  it.each(cases)("%s", (_label, loads, shardCount, expected) => {
    expect(assignGroupFanoutShard(loads, shardCount)).toBe(expected);
  });
});

describe("合批窗口：静默后首条立即发，之后每窗口至多一次", () => {
  const cases: readonly [string, number | null, number, number][] = [
    ["从没发过 → 立即", null, 1_000, 0],
    ["上次发在一个窗口之前 → 立即", 800, 1_000, 0],
    ["恰好满一个窗口 → 立即", 900, 1_000, 0],
    ["窗口内 → 等到窗口尾", 950, 1_000, 50],
    ["刚发完 → 等满整窗", 1_000, 1_000, 100],
  ];
  it.each(cases)("%s", (_label, lastFlushAt, now, delay) => {
    expect(groupBatchFlushDelay({ lastFlushAt, now, windowMs: 100 })).toBe(delay);
  });
});
