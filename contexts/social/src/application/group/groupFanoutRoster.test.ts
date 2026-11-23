import { describe, expect, it } from "vitest";

import { GROUP_FANOUT_REPORT_INTERVAL_MS } from "../../domain/group/groupFanout";
import { createGroupFanoutRoster } from "./groupFanoutRoster";

describe("群 DO 的分片名册", () => {
  it("冷群：第一条连接分到 0 号；没有任何汇报时 0 号因待连接而算活跃", () => {
    const roster = createGroupFanoutRoster();
    expect(roster.activeShards(0)).toEqual([]);
    expect(roster.admit(0)).toBe(0);
    expect(roster.activeShards(0)).toEqual([0]);
    expect(roster.online(0)).toEqual({ members: 0, viewers: 0 });
  });

  it("领票风暴：待连接也计入负载，按容量扩到新分片", () => {
    const roster = createGroupFanoutRoster({ capacity: 2 });
    const shards = Array.from({ length: 6 }, () => roster.admit(0));
    expect(shards).toEqual([0, 0, 1, 1, 2, 2]);
    expect(roster.activeShards(0)).toEqual([0, 1, 2]);
  });

  it("汇报覆盖待连接计数；在线 = 新鲜汇报之和，成员 / 访客分计", () => {
    const roster = createGroupFanoutRoster({ capacity: 1 });
    roster.admit(0);
    roster.admit(0);
    roster.report(0, { members: 1, viewers: 0 }, 3_000);
    roster.report(1, { members: 0, viewers: 1 }, 3_000);
    expect(roster.online(3_000)).toEqual({ members: 1, viewers: 1 });
    expect(roster.activeShards(3_000)).toEqual([0, 1]);
  });

  it("空分片报 0 抹不掉刚领票、还没连上的待连接（否则下个节拍前漏发广播）", () => {
    const roster = createGroupFanoutRoster();
    roster.report(0, { members: 0, viewers: 0 }, 0);
    expect(roster.admit(10_000)).toBe(0);
    roster.report(0, { members: 0, viewers: 0 }, 10_500);
    expect(roster.activeShards(10_500)).toEqual([0]);
    // 领票 2 秒后的汇报仍是 0：视为没连上，作废。
    roster.report(0, { members: 0, viewers: 0 }, 12_000);
    expect(roster.activeShards(12_000)).toEqual([]);
  });

  it("扩容只分新连接；缩容后高编号分片不再分配，排空汇报 0 后不再广播给它", () => {
    const roster = createGroupFanoutRoster({ capacity: 2 });
    roster.report(0, { members: 2, viewers: 0 }, 0);
    roster.report(1, { members: 1, viewers: 0 }, 0);
    // 在线 3 + 新来 1 = 4 → K = 2；1 号更空。
    expect(roster.admit(0)).toBe(1);
    roster.report(0, { members: 1, viewers: 0 }, 5_000);
    roster.report(1, { members: 1, viewers: 0 }, 5_000);
    // 在线 2 + 1 = 3 → K = 2，仍按最空分。
    roster.report(1, { members: 0, viewers: 0 }, 10_000);
    expect(roster.activeShards(10_000)).toEqual([0]);
    expect(roster.admit(10_000)).toBe(0);
  });

  it("汇报过期（3 个节拍没消息）的分片不再计入；没连上的待连接 70 秒后作废", () => {
    const roster = createGroupFanoutRoster();
    roster.report(3, { members: 5, viewers: 0 }, 0);
    expect(roster.activeShards(3 * GROUP_FANOUT_REPORT_INTERVAL_MS)).toEqual([3]);
    expect(roster.activeShards(3 * GROUP_FANOUT_REPORT_INTERVAL_MS + 1)).toEqual([]);
    roster.admit(0);
    expect(roster.activeShards(70_000)).toEqual([0]);
    expect(roster.activeShards(70_001)).toEqual([]);
  });
});
