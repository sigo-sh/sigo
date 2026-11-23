import { describe, expect, it, vi } from "vitest";

import {
  combineAccountHistorySources,
  refetchAllAccountHistorySources,
  refetchFailingAccountHistorySources,
  type AccountHistorySource,
} from "./accountHistorySources";

function source(overrides: Partial<AccountHistorySource> = {}): AccountHistorySource {
  return {
    isAuthoritative: true,
    hasSnapshot: true,
    isError: false,
    refetch: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("多来源历史表的快照 / 失败合成", () => {
  it("全部权威来源都有快照才算有快照", () => {
    expect(combineAccountHistorySources([source(), source()]).hasSnapshot).toBe(true);
    expect(
      combineAccountHistorySources([source(), source({ hasSnapshot: false })]).hasSnapshot,
    ).toBe(false);
  });

  it("任一权威来源失败即整表失败——少一半行不能说成「就这么多行」", () => {
    expect(
      combineAccountHistorySources([source(), source({ isError: true })].slice()).isError,
    ).toBe(true);
  });

  it("非权威来源既不挡快照、也不贡献失败", () => {
    // 这条正是本票最要命的回归：spot / outcome 的成交在非聚合模式下没有 query 在跑，
    // `isError` 恒 false、`hasSnapshot` 在 socket 没连上时恒 false。把它算进来，
    // 「socket 断了」就变成「这张表永远 Loading… 且没有 Retry」。
    const read = combineAccountHistorySources([
      source(),
      source({ isAuthoritative: false, hasSnapshot: false, isError: true }),
    ]);

    expect(read.hasSnapshot).toBe(true);
    expect(read.isError).toBe(false);
  });

  it("一条权威来源都没有时不算已就绪", () => {
    expect(combineAccountHistorySources([source({ isAuthoritative: false })]).hasSnapshot).toBe(
      false,
    );
  });
});

describe("定向 Retry", () => {
  it("只重取真的失败了的来源", async () => {
    const healthy = source();
    const broken = source({ isError: true });

    await refetchFailingAccountHistorySources([healthy, broken]);

    expect(broken.refetch).toHaveBeenCalledTimes(1);
    expect(healthy.refetch).not.toHaveBeenCalled();
  });

  it("一条都没失败时仍重取第一条权威来源（Retry 永远做点什么）", async () => {
    const first = source();
    const second = source();

    await refetchFailingAccountHistorySources([first, second]);

    expect(first.refetch).toHaveBeenCalledTimes(1);
    expect(second.refetch).not.toHaveBeenCalled();
  });

  it("非权威来源不参与重取", async () => {
    const ws = source({ isAuthoritative: false, isError: true });
    const rest = source();

    await refetchFailingAccountHistorySources([rest, ws]);

    expect(ws.refetch).not.toHaveBeenCalled();
    expect(rest.refetch).toHaveBeenCalledTimes(1);
  });
});

describe("用户手势触发的整表重取（SIGLA-642 下拉刷新）", () => {
  it("重取该表**全部**权威来源——下拉后只刷三分之一的行等于骗人", async () => {
    const perp = source();
    const spot = source();
    const outcome = source();

    await refetchAllAccountHistorySources([perp, spot, outcome]);

    expect(perp.refetch).toHaveBeenCalledTimes(1);
    expect(spot.refetch).toHaveBeenCalledTimes(1);
    expect(outcome.refetch).toHaveBeenCalledTimes(1);
  });

  it("不扇出到该表之外：非权威来源（没有 query 在跑）不打", async () => {
    const perp = source();
    const wsOnly = source({ isAuthoritative: false });

    await refetchAllAccountHistorySources([perp, wsOnly]);

    expect(perp.refetch).toHaveBeenCalledTimes(1);
    expect(wsOnly.refetch).not.toHaveBeenCalled();
  });

  it("一条来源失败不阻断其余来源的重取", async () => {
    const broken = source({ refetch: vi.fn(async () => Promise.reject(new Error("boom"))) });
    const healthy = source();

    await expect(refetchAllAccountHistorySources([broken, healthy])).resolves.toBeDefined();

    expect(healthy.refetch).toHaveBeenCalledTimes(1);
  });

  // 单飞不在这层：判据是「上一发手势有没有落地」，测试在 `usePullRefreshFlight` 那边。
});
