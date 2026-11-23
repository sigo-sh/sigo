import { describe, expect, it } from "vitest";

import type { RawDelegatorHistoryEntry, RawValidatorSummary } from "./stakingMappers";
import {
  loadStakingOverview,
  loadValidators,
  type StakingOverviewReader,
  type ValidatorSummaryReader,
} from "./stakingReadProjection";

const USER = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const VALIDATOR = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const;
const SIGNER = "0xcccccccccccccccccccccccccccccccccccccccc" as const;

describe("staking read projection", () => {
  it("把 Validator wire 数据投影成可跨壳消费的读模型", async () => {
    const raw: RawValidatorSummary = {
      validator: VALIDATOR,
      signer: SIGNER,
      name: "Validator",
      description: "description",
      nRecentBlocks: 10,
      stake: 250_000_000,
      isJailed: false,
      isActive: true,
      commission: "0.04",
      stats: [["week", { uptimeFraction: "0.99", predictedApr: "0.02", nSamples: 100 }]],
    };
    const reader: ValidatorSummaryReader = {
      getValidatorSummaries: async () => [raw],
    };

    await expect(loadValidators(reader)).resolves.toMatchObject([
      { address: VALIDATOR, stakeHype: "2.5", commissionPct: "4" },
    ]);
  });

  it("组合五路读取，并统一应用 reward 与 withdrawal 投影规则", async () => {
    const history: RawDelegatorHistoryEntry[] = [
      {
        time: 1,
        hash: "0xinitiated",
        delta: { withdrawal: { amount: "5", phase: "initiated" } },
      },
      {
        time: 2,
        hash: "0xfinalized",
        delta: { withdrawal: { amount: "5", phase: "finalized" } },
      },
    ];
    const reader: StakingOverviewReader = {
      getDelegatorSummary: async () => ({
        delegated: "100",
        undelegated: "20",
        totalPendingWithdrawal: "0",
        nPendingWithdrawals: 0,
      }),
      getDelegations: async () => [
        { validator: VALIDATOR, amount: "100", lockedUntilTimestamp: 123 },
      ],
      getDelegatorRewards: async () => [
        { time: 1, source: "delegation", totalAmount: "1.25" },
        { time: 2, source: "commission", totalAmount: "50" },
      ],
      getDelegatorHistory: async () => history,
    };

    const overview = await loadStakingOverview(reader, USER);

    expect(overview).toMatchObject({
      summary: {
        delegatedHype: "100",
        undelegatedHype: "20",
        pendingWithdrawalHype: "0",
        nPendingWithdrawals: 0,
      },
      delegations: [{ validator: VALIDATOR, amountHype: "100", lockedUntilMs: 123 }],
    });
    expect(overview.rewards.map((reward) => reward.source)).toEqual(["delegation", "commission"]);
    expect(overview.actions[0]).toMatchObject({
      hash: "0xinitiated",
      kind: "withdrawal",
      isSettled: true,
    });
  });
});
