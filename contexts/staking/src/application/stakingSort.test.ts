import { describe, expect, it } from "vitest";

import type { StakingAction, StakingRewardEntry, Validator } from "../domain/Staking";
import type { ValidatorRow } from "./stakingRows";
import {
  DEFAULT_VALIDATOR_SORT,
  sortStakingActions,
  sortStakingRewards,
  sortValidatorRows,
  validatorStatusRank,
} from "./stakingSort";

const ADDR = (n: number) => `0x${String(n).repeat(40).slice(0, 40)}` as Validator["address"];

function validator(over: Partial<Validator> = {}): Validator {
  return {
    address: ADDR(1),
    signer: ADDR(2),
    name: "A",
    description: "d",
    commissionPct: "1",
    stakeHype: "100",
    isActive: true,
    isJailed: false,
    unjailableAfterMs: null,
    nRecentBlocks: 0,
    stats: {},
    ...over,
  };
}

function row(over: Partial<ValidatorRow> = {}): ValidatorRow {
  return { validator: validator(), yourStakeHype: null, uptimePct: null, aprPct: null, ...over };
}

describe("sortValidatorRows", () => {
  it("默认按状态升序 —— 官方出厂序,不是总质押降序", () => {
    expect(DEFAULT_VALIDATOR_SORT).toEqual({ key: "status", direction: "asc" });
  });

  it("stake 按 BigNumber 比,不被字符串序骗到", () => {
    const rows = [
      row({ validator: validator({ name: "small", stakeHype: "9" }) }),
      row({ validator: validator({ name: "big", stakeHype: "10000000000000.5" }) }),
    ];
    expect(sortValidatorRows(rows, { key: "stake", direction: "desc" })[0]!.validator.name).toBe(
      "big",
    );
  });

  it("N/A(null)统一沉底 —— desc 时排在所有有值行之后", () => {
    const rows = [
      row({ aprPct: null, validator: validator({ name: "na" }) }),
      row({ aprPct: "0", validator: validator({ name: "zero" }) }),
    ];
    const sorted = sortValidatorRows(rows, { key: "apr", direction: "desc" });
    expect(sorted.map((r) => r.validator.name)).toEqual(["zero", "na"]);
  });

  it("无委托(null)沉在有委托之后", () => {
    const rows = [
      row({ yourStakeHype: null, validator: validator({ name: "none" }) }),
      row({ yourStakeHype: "0.5", validator: validator({ name: "some" }) }),
    ];
    expect(
      sortValidatorRows(rows, { key: "yourStake", direction: "desc" }).map((r) => r.validator.name),
    ).toEqual(["some", "none"]);
  });

  it("状态权重 Active 0 < Inactive 1 < Offline 2", () => {
    expect(validatorStatusRank(validator())).toBe(0);
    expect(validatorStatusRank(validator({ isActive: false }))).toBe(1);
    expect(validatorStatusRank(validator({ isJailed: true }))).toBe(2);
  });

  it("status 同档内按 stake 升序,且该二级键不跟随方向翻转", () => {
    const rows = [
      row({ validator: validator({ name: "active-big", stakeHype: "900" }) }),
      row({ validator: validator({ name: "offline", stakeHype: "50", isJailed: true }) }),
      row({ validator: validator({ name: "active-small", stakeHype: "10" }) }),
      row({ validator: validator({ name: "inactive", stakeHype: "70", isActive: false }) }),
      row({ validator: validator({ name: "offline-small", stakeHype: "5", isJailed: true }) }),
    ];

    expect(
      sortValidatorRows(rows, { key: "status", direction: "asc" }).map((r) => r.validator.name),
    ).toEqual(["active-small", "active-big", "inactive", "offline-small", "offline"]);

    // desc 只翻状态档次序;档内仍是 stake 升序(官方实测)。
    expect(
      sortValidatorRows(rows, { key: "status", direction: "desc" }).map((r) => r.validator.name),
    ).toEqual(["offline-small", "offline", "inactive", "active-small", "active-big"]);
  });

  it("不原地改入参数组", () => {
    const rows = [row({ validator: validator({ stakeHype: "1" }) }), row()];
    const snapshot = [...rows];
    sortValidatorRows(rows, { key: "stake", direction: "desc" });
    expect(rows).toEqual(snapshot);
  });

  it("name 文本比较口径同官方 Oh：toLowerCase + code unit 比较，emoji 开头的名字沉在 ASCII 之后(asc)", () => {
    const rows = [
      row({ validator: validator({ name: "🦊 FoxPurr" }) }),
      row({ validator: validator({ name: "🏄 StakeFlow 🌊" }) }),
      row({ validator: validator({ name: "Zeon" }) }),
      row({ validator: validator({ name: "0ranG3cluB" }) }),
    ];

    expect(
      sortValidatorRows(rows, { key: "name", direction: "asc" }).map((r) => r.validator.name),
    ).toEqual(["0ranG3cluB", "Zeon", "🏄 StakeFlow 🌊", "🦊 FoxPurr"]);

    // desc 翻转：emoji 开头的两项排在最前，🦊 FoxPurr 在 🏄 StakeFlow 🌊 之前(官方实测序)。
    expect(
      sortValidatorRows(rows, { key: "name", direction: "desc" }).map((r) => r.validator.name),
    ).toEqual(["🦊 FoxPurr", "🏄 StakeFlow 🌊", "Zeon", "0ranG3cluB"]);
  });

  it("name 文本比较大小写不敏感 —— 同 localeCompare 时代的手感保留，只是不再按整理序", () => {
    const rows = [
      row({ validator: validator({ name: "bravo" }) }),
      row({ validator: validator({ name: "Alpha" }) }),
      row({ validator: validator({ name: "charlie" }) }),
    ];

    expect(
      sortValidatorRows(rows, { key: "name", direction: "asc" }).map((r) => r.validator.name),
    ).toEqual(["Alpha", "bravo", "charlie"]);
  });

  it("name 相等时比较器返回 0，不改变相对位置", () => {
    const rows = [
      row({ validator: validator({ name: "Same", address: ADDR(1) }) }),
      row({ validator: validator({ name: "Same", address: ADDR(2) }) }),
    ];

    expect(
      sortValidatorRows(rows, { key: "name", direction: "asc" }).map((r) => r.validator.address),
    ).toEqual([ADDR(1), ADDR(2)]);
  });
});

describe("sortStakingRewards / sortStakingActions", () => {
  const rewards: StakingRewardEntry[] = [
    { timeMs: 1, source: "delegation", amountHype: "2" },
    { timeMs: 2, source: "commission", amountHype: "10" },
  ];

  it("reward 金额按 BigNumber 降序", () => {
    expect(sortStakingRewards(rewards, { key: "amount", direction: "desc" })[0]!.amountHype).toBe(
      "10",
    );
  });

  it("action 时间降序 = 最新在前", () => {
    const actions: StakingAction[] = [
      {
        id: "0xa",
        hash: "0xa",
        timeMs: 1,
        kind: "deposit",
        amountHype: "1",
        validator: null,
        withdrawalPhase: null,
        completionMs: null,
        isSettled: false,
      },
      {
        id: "0xb",
        hash: "0xb",
        timeMs: 2,
        kind: "delegate",
        amountHype: "1",
        validator: ADDR(1),
        withdrawalPhase: null,
        completionMs: null,
        isSettled: false,
      },
    ];
    expect(sortStakingActions(actions, { key: "time", direction: "desc" })[0]!.hash).toBe("0xb");
  });
});
