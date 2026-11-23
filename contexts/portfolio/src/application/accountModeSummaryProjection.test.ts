/**
 * 摘要投影器：输入身份不变就不重算（ADR-0129 决策 3 的可断言形态）。
 *
 * 这条不是性能优化的附注——它是本轮修复的**机制本身**：WS 帧 ~5s 一次，而消费方每次 render
 * 都会调一次投影。没有它，`buildAccountModeSummary` 仍然是每 render 跑一趟。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { SpotUsdcMarketIndex } from "@sigla/spot/testing";

import {
  accountModeSummaryProjectorFor,
  createAccountModeSummaryProjector,
  type AccountModeSummaryInputs,
} from "./accountModeSummaryProjection";

const valuation = new SpotUsdcMarketIndex([]).valuationWith(() => new BigNumber(1));

function inputs(overrides: Partial<AccountModeSummaryInputs> = {}): AccountModeSummaryInputs {
  return {
    mode: "unifiedAccount",
    spotUnavailable: false,
    outcomeUnavailable: false,
    balances: [{ token: 0, total: new BigNumber("100") }],
    valuation,
    outcomeMarkets: [],
    perpsDexes: undefined,
    portfolioMarginRatio: undefined,
    usdcToken: 0,
    portfolioBorrowRatios: new Map(),
    lendingSupplies: undefined,
    ...overrides,
  };
}

describe("createAccountModeSummaryProjector", () => {
  it("输入逐槽同身份 ⇒ 交回**同一个**成品（身份稳定，下游不重渲）", () => {
    const project = createAccountModeSummaryProjector();
    const same = inputs();

    const first = project(same);
    // 新的入参对象、但每个字段都是同一个身份——这正是每次 render 的实际形态。
    const second = project({ ...same });

    expect(second).toBe(first);
  });

  it("任一槽位换身份即重算（余额数组是最常变的那个）", () => {
    const project = createAccountModeSummaryProjector();
    const first = project(inputs());

    const next = project(inputs({ balances: [{ token: 0, total: new BigNumber("100") }] }));
    expect(next).not.toBe(first);
    // 值相同、身份不同：重算是对的，结果也该一致。
    expect(next).toEqual(first);
  });

  it("读态翻转（spot 不可用）让估值整片置空，不是沿用旧值", () => {
    const project = createAccountModeSummaryProjector();
    const ready = project(inputs());
    const degraded = project(inputs({ spotUnavailable: true }));

    expect(ready).not.toBe(degraded);
    expect(ready.kind === "unified" ? ready.portfolioValueUsdc?.toFixed() : null).toBe("100");
    expect(
      degraded.kind === "unified" ? degraded.portfolioValueUsdc : "unexpected",
    ).toBeUndefined();
  });

  it("新增输入字段不会被静默漏比（按 key 遍历而非位置数组）", () => {
    const project = createAccountModeSummaryProjector();
    const base = inputs();
    project(base);

    // 多一个槽位即视为不同输入——漏比一个字段的后果是「余额变了数字不动」。
    const extended = { ...base, futureSlice: {} } as unknown as AccountModeSummaryInputs;
    expect(project(extended)).not.toBe(project(base));
  });
});

describe("accountModeSummaryProjectorFor", () => {
  it("同一地址的多个消费方共享同一份成品；不同地址各自成缓存", () => {
    const user = "0x7fea6971eb1663623690edbb779a05dd9440d824";
    const other = "0x0000000000000000000000000000000000000001";
    const shared = inputs();

    const fromA = accountModeSummaryProjectorFor(user)(shared);
    const fromB = accountModeSummaryProjectorFor(user)({ ...shared });
    expect(fromB).toBe(fromA);

    expect(accountModeSummaryProjectorFor(other)).not.toBe(accountModeSummaryProjectorFor(user));
  });
});
