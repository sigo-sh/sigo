import { describe, expect, it } from "vitest";

import type { UserFunding } from "../../domain/entities/AccountDto";
import { projectFundingHistoryAll } from "./perpsAccountFeeds";

function funding(time: number, coin = "ETH"): UserFunding {
  return { time, coin, usdc: "-0.01", szi: "1", fundingRate: "0.0001" };
}

describe("projectFundingHistoryAll（SIG-50 R7）", () => {
  it("REST 全量 ∪ WS 增量，去重、按时间倒序、不截断", () => {
    const all = [funding(1), funding(2)];
    const recent = [funding(3), funding(2)];
    expect(projectFundingHistoryAll(all, recent).map((event) => event.time)).toEqual([3, 2, 1]);
  });

  it("同一对输入只算一次：交回同一个数组", () => {
    const all = [funding(1)];
    const recent = [funding(2)];
    const first = projectFundingHistoryAll(all, recent);
    expect(projectFundingHistoryAll(all, recent)).toBe(first);
  });

  it("任一输入换身份即重算", () => {
    const all = [funding(1)];
    const first = projectFundingHistoryAll(all, [funding(2)]);
    const second = projectFundingHistoryAll(all, [funding(2), funding(3)]);
    expect(second).not.toBe(first);
    expect(second.map((event) => event.time)).toEqual([3, 2, 1]);
    expect(projectFundingHistoryAll([funding(1)], [funding(2)])).not.toBe(first);
  });
});
