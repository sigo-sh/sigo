// web / mobile Staking 页共用的页面派生（SIGLA-1052）：两壳经 headless 读模型 hook 消费的同一批纯函数。
import { describe, expect, it } from "vitest";

import {
  buildStakingActionCsv,
  buildStakingRewardCsv,
  STAKING_ACTION_CSV_FILE_NAME,
  STAKING_REWARD_CSV_FILE_NAME,
} from "./application/export/stakingCsv";
import {
  buildStakingBalances,
  hasStakedHype,
  projectStakingBalanceRows,
  totalStakingAccountHype,
} from "./application/stakingBalances";
import {
  formatCompactHype,
  formatStakingAccountHype,
  formatStakingCountdown,
  formatYourStakeHype,
  stakingTransferCountdown,
} from "./application/stakingFormat";
import { nextStakingSort } from "./application/stakingSort";
import {
  buildValidatorOptions,
  findValidator,
  validatorLabeler,
} from "./application/validatorOptions";
import { findDelegation, isDelegationLocked } from "./domain/delegationLock";
import type {
  Delegation,
  StakingAction,
  StakingRewardEntry,
  StakingSummary,
  Validator,
} from "./domain/Staking";
import { validatorStatus } from "./domain/validatorStatus";

const ADDR_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Validator["address"];
const ADDR_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as Validator["address"];
const ADDR_C = "0xcccccccccccccccccccccccccccccccccccccccc" as Validator["address"];

function validator(
  address: Validator["address"],
  stakeHype: string,
  extra: Partial<Validator> = {},
): Validator {
  return {
    address,
    signer: address,
    name: `name-${address.slice(2, 4)}`,
    description: "",
    commissionPct: "1",
    stakeHype,
    isActive: true,
    isJailed: false,
    unjailableAfterMs: null,
    nRecentBlocks: 0,
    stats: {},
    ...extra,
  };
}

function action(extra: Partial<StakingAction>): StakingAction {
  return {
    id: "0x1",
    hash: "0x1",
    timeMs: 0,
    kind: "delegate",
    amountHype: "1",
    validator: null,
    withdrawalPhase: null,
    completionMs: null,
    isSettled: false,
    ...extra,
  };
}

describe("buildValidatorOptions", () => {
  // 大数与长尾小数：裸 Number 相减会错序，BigNumber 必须排对。
  const validators = [
    validator(ADDR_A, "9007199254740993.1"),
    validator(ADDR_B, "9007199254740993.2", { isJailed: true }),
    validator(ADDR_C, "0.00000001"),
  ];
  const delegations: Delegation[] = [
    { validator: ADDR_C, amountHype: "5", lockedUntilMs: 0 },
    {
      validator: ADDR_A.toUpperCase() as Delegation["validator"],
      amountHype: "2",
      lockedUntilMs: 0,
    },
  ];

  it("stake：列全部（含 jailed），右侧量 = validator 总质押，按量 BigNumber desc", () => {
    const options = buildValidatorOptions(validators, delegations, false);
    expect(options.map((o) => o.validator.address)).toEqual([ADDR_B, ADDR_A, ADDR_C]);
    expect(options[0]!.amountHype).toBe("9007199254740993.2");
  });

  it("unstake：只列有委托的（地址大小写不敏感），右侧量 = 用户委托量，按量 desc", () => {
    const options = buildValidatorOptions(validators, delegations, true);
    expect(options.map((o) => [o.validator.address, o.amountHype])).toEqual([
      [ADDR_C, "5"],
      [ADDR_A, "2"],
    ]);
  });
});

describe("findDelegation / isDelegationLocked", () => {
  const delegations: Delegation[] = [{ validator: ADDR_A, amountHype: "3", lockedUntilMs: 1_000 }];

  it("按 validator 地址大小写不敏感定位；未选 / 无委托 → undefined", () => {
    expect(findDelegation(delegations, ADDR_A.toUpperCase())?.amountHype).toBe("3");
    expect(findDelegation(delegations, ADDR_B)).toBeUndefined();
    expect(findDelegation(delegations, null)).toBeUndefined();
  });

  it("1 天锁定：lockedUntilMs 严格大于 now 才算锁定；无委托不锁", () => {
    expect(isDelegationLocked(delegations[0], 999)).toBe(true);
    expect(isDelegationLocked(delegations[0], 1_000)).toBe(false);
    expect(isDelegationLocked(undefined, 0)).toBe(false);
  });
});

describe("buildStakingBalances / projectStakingBalanceRows", () => {
  const summary: StakingSummary = {
    delegatedHype: "10",
    undelegatedHype: "2.5",
    pendingWithdrawalHype: "1",
    nPendingWithdrawals: 2,
  };

  it("四个余额：spot 可动用额来自壳注入；数据未到一律 0", () => {
    expect(buildStakingBalances({ spotAvailableHype: "7", summary })).toEqual({
      availableToTransferHype: "7",
      availableToStakeHype: "2.5",
      totalStakedHype: "10",
      pendingWithdrawalHype: "1",
      nPendingWithdrawals: 2,
    });
    expect(buildStakingBalances({ spotAvailableHype: undefined, summary: undefined })).toEqual({
      availableToTransferHype: "0",
      availableToStakeHype: "0",
      totalStakedHype: "0",
      pendingWithdrawalHype: "0",
      nPendingWithdrawals: 0,
    });
  });

  it("四行按官方顺序、8 位小数 + HYPE；pending 行有笔数时带 (n)", () => {
    const balances = buildStakingBalances({ spotAvailableHype: "1234.5", summary });
    expect(projectStakingBalanceRows(balances)).toEqual([
      { key: "availableToTransfer", value: "1,234.50000000 HYPE" },
      { key: "availableToStake", value: "2.50000000 HYPE" },
      { key: "totalStaked", value: "10.00000000 HYPE" },
      { key: "pendingWithdrawals", value: "1.00000000 HYPE (2)" },
    ]);
  });

  it("pending 零笔不带后缀；hide 掉的行不出现", () => {
    const balances = buildStakingBalances({
      spotAvailableHype: "0",
      summary: { ...summary, nPendingWithdrawals: 0 },
    });
    const rows = projectStakingBalanceRows(balances, {
      hide: ["availableToTransfer", "totalStaked"],
    });
    expect(rows).toEqual([
      { key: "availableToStake", value: "2.50000000 HYPE" },
      { key: "pendingWithdrawals", value: "1.00000000 HYPE" },
    ]);
  });
});

describe("totalStakingAccountHype", () => {
  it("已委托 + 未委托 + 提取队列，BigNumber 精确加总", () => {
    const summary: StakingSummary = {
      delegatedHype: "0.1",
      undelegatedHype: "0.2",
      pendingWithdrawalHype: "0.00000001",
      nPendingWithdrawals: 1,
    };
    expect(totalStakingAccountHype(summary).toFixed()).toBe("0.30000001");
  });
});

describe("validatorLabeler", () => {
  it("名字: 地址；地址大小写不敏感；未知 validator 名字为空", () => {
    const label = validatorLabeler([validator(ADDR_A, "1", { name: "Alpha" })]);
    expect(label(ADDR_A.toUpperCase())).toBe(`Alpha: ${ADDR_A.toUpperCase()}`);
    expect(label(ADDR_B)).toBe(`: ${ADDR_B}`);
  });
});

describe("staking CSV", () => {
  it("文件名照官方", () => {
    expect(STAKING_REWARD_CSV_FILE_NAME).toBe("rewardHistory.csv");
    expect(STAKING_ACTION_CSV_FILE_NAME).toBe("actionHistory.csv");
  });

  it("reward：表头 + 未格式化的原始金额（导出物是数据不是展示串）", () => {
    const rows: StakingRewardEntry[] = [
      { timeMs: Date.UTC(2026, 0, 2, 3, 4, 5), source: "delegation", amountHype: "1.23456789" },
    ];
    const csv = buildStakingRewardCsv(rows, "en-US");
    expect(csv.split("\n")[0]).toBe("time,source,amount");
    expect(csv).toContain("2026");
    expect(csv).toContain("delegation,1.23456789");
  });

  it("action：withdrawal 带 phase，validator 用纯地址，无 validator 为空（官方 CSV 口径，SIGLA-1332）", () => {
    const rows = [
      action({ kind: "withdrawal", amountHype: "2", withdrawalPhase: "initiated" }),
      action({ hash: "0x2", amountHype: "3", validator: ADDR_A }),
    ];
    const csv = buildStakingActionCsv(rows, "en-US");
    const [header, first, second] = csv.split("\n");
    expect(header).toBe("time,action,validator,amount");
    expect(first).toMatch(/,withdrawal:initiated,,2$/);
    expect(second).toContain(`,delegate,${ADDR_A},3`);
  });
});

describe("倒计时格式化", () => {
  it("不足一天只出时钟，超过一天带天数前缀，负数归零", () => {
    expect(formatStakingCountdown(3661_000)).toBe("01:01:01");
    expect(formatStakingCountdown(2 * 86_400_000 + 3661_000)).toBe("2d 01:01:01");
    expect(formatStakingCountdown(-5000)).toBe("00:00:00");
  });

  it("stakingTransferCountdown：已配对或已到点 → null（已完成），否则剩余时钟", () => {
    expect(stakingTransferCountdown({ completionMs: 10_000, isSettled: false }, 6_000)).toBe(
      "00:00:04",
    );
    expect(stakingTransferCountdown({ completionMs: 10_000, isSettled: false }, 10_000)).toBeNull();
    expect(stakingTransferCountdown({ completionMs: 10_000, isSettled: true }, 0)).toBeNull();
  });
});

describe("formatCompactHype", () => {
  it("按 locale 出紧凑量（官方同款 notation: compact）", () => {
    expect(formatCompactHype("1234567", "en-US")).toBe("1.2m");
    expect(formatCompactHype("950", "en-US")).toBe("950");
  });
});

describe("nextStakingSort", () => {
  it("换列时从 asc 起 —— 官方三张表首次点列头都是升序", () => {
    expect(nextStakingSort({ key: "stake", direction: "desc" }, "name")).toEqual({
      key: "name",
      direction: "asc",
    });
  });

  it("点同一列翻向", () => {
    expect(nextStakingSort({ key: "name", direction: "asc" }, "name")).toEqual({
      key: "name",
      direction: "desc",
    });
    expect(nextStakingSort({ key: "name", direction: "desc" }, "name")).toEqual({
      key: "name",
      direction: "asc",
    });
  });
});

describe("validatorStatus", () => {
  it("isActive=false → inactive；active 且 jailed → offline（官方文案）；否则 active", () => {
    expect(validatorStatus(validator(ADDR_A, "1", { isActive: false, isJailed: true }))).toBe(
      "inactive",
    );
    expect(validatorStatus(validator(ADDR_A, "1", { isJailed: true }))).toBe("offline");
    expect(validatorStatus(validator(ADDR_A, "1"))).toBe("active");
  });
});

describe("formatStakingAccountHype", () => {
  it("Portfolio 统计卡 Staking Account：整数、四舍五入（官方 toLocaleString 0 位小数）、千分位", () => {
    expect(formatStakingAccountHype("0.1")).toBe("0");
    expect(formatStakingAccountHype("0.5")).toBe("1");
    expect(formatStakingAccountHype("1234.49999999")).toBe("1,234");
  });
});

describe("formatYourStakeHype", () => {
  it("Your Stake 列四舍五入取整（Stake 列是 floor，同一个 12.5 出两个值）", () => {
    expect(formatYourStakeHype("12.5")).toBe("13");
    expect(formatYourStakeHype("12.4")).toBe("12");
    expect(formatYourStakeHype("1234.6")).toBe("1,235");
  });
});

describe("写入口判据（SIGLA-1054）", () => {
  it("findValidator：地址大小写不敏感；未选 / 不在列表 → undefined", () => {
    const validators = [validator(ADDR_A, "1"), validator(ADDR_B, "2")];
    expect(findValidator(validators, ADDR_B.toUpperCase().replace("0X", "0x"))?.address).toBe(
      ADDR_B,
    );
    expect(findValidator(validators, null)).toBeUndefined();
    expect(findValidator(validators, ADDR_C)).toBeUndefined();
  });

  it("hasStakedHype：Total Staked > 0 才算有委托（BigNumber 比较，含极小尾数）", () => {
    const balances = (delegatedHype: string) =>
      buildStakingBalances({
        spotAvailableHype: undefined,
        summary: {
          delegatedHype,
          undelegatedHype: "0",
          pendingWithdrawalHype: "0",
          nPendingWithdrawals: 0,
        },
      });
    expect(hasStakedHype(balances("0"))).toBe(false);
    expect(hasStakedHype(balances("0.00000001"))).toBe(true);
    expect(
      hasStakedHype(buildStakingBalances({ spotAvailableHype: undefined, summary: undefined })),
    ).toBe(false);
  });
});
