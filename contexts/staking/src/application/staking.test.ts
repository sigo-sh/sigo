import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { Delegation } from "../domain/Staking";
import { formatHypeAmount, formatHypeInteger, formatStakingPercent } from "./stakingFormat";
import {
  mapDelegations,
  mapStakingActions,
  mapStakingRewards,
  mapStakingSummary,
  mapValidators,
  settledWithdrawalHashes,
  type RawDelegation,
  type RawDelegatorHistoryEntry,
  type RawDelegatorReward,
  type RawDelegatorSummary,
  type RawValidatorSummary,
} from "./stakingMappers";
import { projectValidatorRows, totalNetworkStakeHype } from "./stakingRows";

const ADDR_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const ADDR_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const;
const SIGNER = "0x1111111111111111111111111111111111111111" as const;

function rawValidator(over: Partial<RawValidatorSummary> = {}): RawValidatorSummary {
  return {
    validator: ADDR_A,
    signer: SIGNER,
    name: "ValiDAO",
    description: "Free-range, organic, farm-to-table validation",
    nRecentBlocks: 42,
    commission: "0.04",
    stake: 658954750407522, // wei(8 位)→ 6,589,547.50407522 HYPE
    isActive: true,
    isJailed: false,
    unjailableAfter: null,
    stats: [
      ["day", { uptimeFraction: "1.0", predictedApr: "0.0215517564", nSamples: 1439 }],
      ["week", { uptimeFraction: "0.9994", predictedApr: "0.0210000000", nSamples: 10058 }],
      ["month", { uptimeFraction: "0.99", predictedApr: "0.0205000000", nSamples: 43005 }],
    ],
    ...over,
  };
}

describe("mapValidators(单位归一化)", () => {
  it("stake wei÷1e8、commission×100,stats 按 bucket 原样保留", () => {
    const [v] = mapValidators([rawValidator()]);

    expect(v!.address).toBe(ADDR_A);
    expect(v!.signer).toBe(SIGNER);
    expect(v!.commissionPct).toBe("4");
    expect(v!.stakeHype).toBe("6589547.50407522");
    expect(v!.nRecentBlocks).toBe(42);
    expect(v!.unjailableAfterMs).toBeNull();
    expect(v!.stats.week).toEqual({
      uptimeFraction: "0.9994",
      predictedApr: "0.0210000000",
      nSamples: 10058,
    });
  });

  it("不在 mapper 里挑窗口 —— 三档全带出来,选档是 row 投影的事", () => {
    const [v] = mapValidators([rawValidator()]);
    expect(Object.keys(v!.stats).sort()).toEqual(["day", "month", "week"]);
  });
});

describe("projectValidatorRows(样本齐位 = N/A 的真判据)", () => {
  const peer = (nSamples: number, over: Partial<RawValidatorSummary> = {}) =>
    rawValidator({
      stats: [["week", { uptimeFraction: "0.5", predictedApr: "0.03", nSamples }]],
      ...over,
    });

  it("nSamples 等于全体峰值的行出数字", () => {
    const validators = mapValidators([peer(100), peer(100, { validator: ADDR_B })]);
    const rows = projectValidatorRows(validators, [], "week");

    expect(rows.map((r) => r.aprPct)).toEqual(["3", "3"]);
    expect(rows.map((r) => r.uptimePct)).toEqual(["50", "50"]);
  });

  it("nSamples 低于峰值的行是 N/A —— 不是缺数据,是无可比性", () => {
    const validators = mapValidators([peer(100), peer(99, { validator: ADDR_B })]);
    const rows = projectValidatorRows(validators, [], "week");

    expect(rows[0]!.aprPct).toBe("3");
    expect(rows[1]!.aprPct).toBeNull();
    expect(rows[1]!.uptimePct).toBeNull();
  });

  it("整个 bucket 缺失 → 全行 N/A,不抛错", () => {
    const validators = mapValidators([rawValidator({ stats: [] })]);
    expect(projectValidatorRows(validators, [], "week")[0]!.aprPct).toBeNull();
  });

  it("换 bucket 换的是数字,不是齐位判据本身", () => {
    const validators = mapValidators([rawValidator(), rawValidator({ validator: ADDR_B })]);

    expect(projectValidatorRows(validators, [], "day")[0]!.aprPct).toBe("2.15517564");
    expect(projectValidatorRows(validators, [], "month")[0]!.aprPct).toBe("2.05");
  });

  it("Your Stake 按 validator 地址大小写无关匹配,无委托为 null", () => {
    const validators = mapValidators([rawValidator(), rawValidator({ validator: ADDR_B })]);
    const delegations: Delegation[] = [
      { validator: ADDR_A.toUpperCase() as typeof ADDR_A, amountHype: "12.5", lockedUntilMs: 0 },
    ];
    const rows = projectValidatorRows(validators, delegations, "week");

    expect(rows[0]!.yourStakeHype).toBe("12.5");
    expect(rows[1]!.yourStakeHype).toBeNull();
  });
});

describe("totalNetworkStakeHype", () => {
  it("Σ stakeHype —— HL 无此聚合 endpoint,客户端自算", () => {
    const validators = mapValidators([
      rawValidator({ stake: 100_000_000 }),
      rawValidator({ validator: ADDR_B, stake: 250_000_000 }),
    ]);
    expect(totalNetworkStakeHype(validators)).toBe("3.5");
  });

  it("空列表 → '0'", () => {
    expect(totalNetworkStakeHype([])).toBe("0");
  });
});

describe("mapStakingSummary / mapDelegations / mapStakingRewards", () => {
  it("delegatorSummary 投影", () => {
    const raw: RawDelegatorSummary = {
      delegated: "1000.5",
      undelegated: "10",
      totalPendingWithdrawal: "5",
      nPendingWithdrawals: 1,
    };
    expect(mapStakingSummary(raw)).toEqual({
      delegatedHype: "1000.5",
      undelegatedHype: "10",
      pendingWithdrawalHype: "5",
      nPendingWithdrawals: 1,
    });
  });

  it("delegations 投影(amount→amountHype,lockedUntilTimestamp→lockedUntilMs)", () => {
    const raw: RawDelegation[] = [{ validator: ADDR_A, amount: "100", lockedUntilTimestamp: 1234 }];
    expect(mapDelegations(raw)).toEqual([
      { validator: ADDR_A, amountHype: "100", lockedUntilMs: 1234 },
    ]);
  });

  it("rewards 投影保留 commission 档 —— 过滤只发生在累计口径", () => {
    const raw: RawDelegatorReward[] = [
      { time: 1, source: "delegation", totalAmount: "1.5" },
      { time: 2, source: "commission", totalAmount: "99" },
    ];
    expect(mapStakingRewards(raw).map((r) => r.source)).toEqual(["delegation", "commission"]);
  });
});

describe("mapStakingActions(delegatorHistory 投影)", () => {
  const deposit: RawDelegatorHistoryEntry = {
    time: 1000,
    hash: "0xdep",
    delta: { cDeposit: { amount: "5" } },
  };
  const delegate: RawDelegatorHistoryEntry = {
    time: 2000,
    hash: "0xdel",
    delta: { delegate: { validator: ADDR_A, amount: "3", isUndelegate: false } },
  };
  const undelegate: RawDelegatorHistoryEntry = {
    time: 3000,
    hash: "0xund",
    delta: { delegate: { validator: ADDR_A, amount: "3", isUndelegate: true } },
  };

  it("三态 delta → 四种动作,validator 只在 delegate/undelegate 上", () => {
    const actions = mapStakingActions([deposit, delegate, undelegate]);

    expect(actions.map((a) => a.kind)).toEqual(["deposit", "delegate", "undelegate"]);
    expect(actions[0]!.validator).toBeNull();
    expect(actions[1]!.validator).toBe(ADDR_A);
    expect(actions[2]!.kind).toBe("undelegate");
  });

  it("initiated 的 withdrawal 带 completionMs = time + 7d;finalized 不带", () => {
    const actions = mapStakingActions([
      { time: 1000, hash: "0xw1", delta: { withdrawal: { amount: "1", phase: "initiated" } } },
      { time: 2000, hash: "0xw2", delta: { withdrawal: { amount: "9", phase: "finalized" } } },
    ]);

    expect(actions[0]!.completionMs).toBe(1000 + 604_800_000);
    expect(actions[1]!.completionMs).toBeNull();
  });
});

describe("mapStakingActions 行身份 id（SIGLA-1329）", () => {
  const ZERO_HASH = "0x" + "0".repeat(64);
  const deposit: RawDelegatorHistoryEntry = {
    time: 1000,
    hash: "0xdep",
    delta: { cDeposit: { amount: "5" } },
  };
  const delegate: RawDelegatorHistoryEntry = {
    time: 2000,
    hash: "0xdel",
    delta: { delegate: { validator: ADDR_A, amount: "3", isUndelegate: false } },
  };

  it("hash 非零时 id = hash", () => {
    const actions = mapStakingActions([deposit, delegate]);
    expect(actions.map((a) => a.id)).toEqual(["0xdep", "0xdel"]);
  });

  it("多条同时间同额全零 hash 的 finalized withdrawal：id 按 wire 原序追加序号，两两不同", () => {
    const raw: RawDelegatorHistoryEntry[] = [
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "1", phase: "finalized" } } },
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "1", phase: "finalized" } } },
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "1", phase: "finalized" } } },
    ];
    const ids = mapStakingActions(raw).map((a) => a.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids).toEqual(["5000-withdrawal-1#1", "5000-withdrawal-1#2", "5000-withdrawal-1#3"]);
  });

  it("全零 hash 但金额不同：id 按各自 base 分组，不互相冲突", () => {
    const raw: RawDelegatorHistoryEntry[] = [
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "1", phase: "finalized" } } },
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "2", phase: "finalized" } } },
    ];
    const ids = mapStakingActions(raw).map((a) => a.id);
    expect(ids).toEqual(["5000-withdrawal-1#1", "5000-withdrawal-2#1"]);
  });

  it("全零 hash 与真 hash 混排：id 全局唯一，互不影响", () => {
    const raw: RawDelegatorHistoryEntry[] = [
      deposit,
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "1", phase: "finalized" } } },
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "1", phase: "finalized" } } },
      delegate,
    ];
    const ids = mapStakingActions(raw).map((a) => a.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids).toEqual(["0xdep", "5000-withdrawal-1#1", "5000-withdrawal-1#2", "0xdel"]);
  });

  it("同一份 wire 映射两次得到相同 id（确定性）", () => {
    const raw: RawDelegatorHistoryEntry[] = [
      deposit,
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "1", phase: "finalized" } } },
      { time: 5000, hash: ZERO_HASH, delta: { withdrawal: { amount: "1", phase: "finalized" } } },
    ];
    expect(mapStakingActions(raw).map((a) => a.id)).toEqual(
      mapStakingActions(raw).map((a) => a.id),
    );
  });
});

describe("settledWithdrawalHashes(按金额 FIFO 配对)", () => {
  it("同额 initiated 与 finalized 按时间序先进先出配对", () => {
    const settled = settledWithdrawalHashes([
      { time: 1, hash: "0xa", delta: { withdrawal: { amount: "10", phase: "initiated" } } },
      { time: 2, hash: "0xb", delta: { withdrawal: { amount: "10", phase: "initiated" } } },
      { time: 3, hash: "0xc", delta: { withdrawal: { amount: "10", phase: "finalized" } } },
    ]);

    expect([...settled]).toEqual(["0xa"]);
  });

  it("不同金额各排各的队,不串号", () => {
    const settled = settledWithdrawalHashes([
      { time: 1, hash: "0xa", delta: { withdrawal: { amount: "10", phase: "initiated" } } },
      { time: 2, hash: "0xb", delta: { withdrawal: { amount: "20", phase: "initiated" } } },
      { time: 3, hash: "0xc", delta: { withdrawal: { amount: "20", phase: "finalized" } } },
    ]);

    expect([...settled]).toEqual(["0xb"]);
  });

  it("乱序输入先按时间排,配对结果与顺序无关", () => {
    const settled = settledWithdrawalHashes([
      { time: 3, hash: "0xc", delta: { withdrawal: { amount: "10", phase: "finalized" } } },
      { time: 2, hash: "0xb", delta: { withdrawal: { amount: "10", phase: "initiated" } } },
      { time: 1, hash: "0xa", delta: { withdrawal: { amount: "10", phase: "initiated" } } },
    ]);

    expect([...settled]).toEqual(["0xa"]);
  });

  it("非 withdrawal 流水不参与配对", () => {
    expect(
      settledWithdrawalHashes([
        { time: 1, hash: "0xdep", delta: { cDeposit: { amount: "10" } } },
        { time: 2, hash: "0xa", delta: { withdrawal: { amount: "10", phase: "initiated" } } },
      ]).size,
    ).toBe(0);
  });

  it("mapStakingActions 把配对结果写进 isSettled,未配对的仍在队列", () => {
    const actions = mapStakingActions([
      { time: 1, hash: "0xa", delta: { withdrawal: { amount: "10", phase: "initiated" } } },
      { time: 2, hash: "0xb", delta: { withdrawal: { amount: "10", phase: "initiated" } } },
      { time: 3, hash: "0xc", delta: { withdrawal: { amount: "10", phase: "finalized" } } },
    ]);

    expect(actions[0]!.isSettled).toBe(true);
    expect(actions[1]!.isSettled).toBe(false);
  });
});

describe("formatters(取整方向逐项照抄官方)", () => {
  it("头部卡与 Stake 列 floor,Your Stake 列 round —— 同一个 12.9 出两个值", () => {
    expect(formatHypeInteger("12.9")).toBe("12");
    expect(formatHypeInteger("12.9", BigNumber.ROUND_HALF_UP)).toBe("13");
  });

  it("整数展示带千分位", () => {
    expect(formatHypeInteger("6589547.50407522")).toBe("6,589,547");
  });

  it("Staking Balance 四行是 8 位小数", () => {
    expect(formatHypeAmount("2.667396")).toBe("2.66739600");
  });

  it("百分比固定 2 位,null → N/A", () => {
    expect(formatStakingPercent("2.15517564")).toBe("2.16%");
    expect(formatStakingPercent(null)).toBe("N/A");
  });
});
