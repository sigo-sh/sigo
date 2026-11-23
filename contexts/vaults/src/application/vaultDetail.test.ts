import { describe, expect, it } from "vitest";

import {
  vaultDepositLockupDays,
  type VaultDetail,
  type VaultPersonalPerformance,
  type VaultPortfolioRange,
  type VaultPortfolioSnapshot,
} from "../domain/Vault";
import {
  availableVaultDetailRanges,
  findVaultDepositorEquity,
  formatVaultSignedUsd,
  latestVaultPnl,
  latestVaultVolume,
  projectVaultHeroChart,
  vaultWithdrawableEquityUsd,
} from "./vaultDetail";

describe("formatVaultSignedUsd", () => {
  it.each(["-0", "-0.004"])("把舍入后为零的 %s 归一为无符号金额", (value) => {
    expect(formatVaultSignedUsd(value, 2)).toBe("$0.00");
  });
});

describe("vaultWithdrawableEquityUsd", () => {
  it("优先使用当前 follower vault equity，并在缺 follower 时回退 discovery equity", () => {
    const detail = makeDetail([]);
    expect(
      vaultWithdrawableEquityUsd({
        ...detail,
        yourDepositUsd: "5",
        followerState: {
          user: "0x1",
          vaultEquityUsd: "4.999",
          pnlUsd: "0",
          allTimePnlUsd: "0",
          daysFollowing: 0,
          vaultEntryTime: 0,
          lockupUntil: 9_999_999_999_999,
        },
      }),
    ).toBe("4.999");
    expect(vaultWithdrawableEquityUsd({ ...detail, yourDepositUsd: "5" })).toBe("5");
  });
});

function makeDetail(portfolio: readonly VaultPortfolioSnapshot[]): VaultDetail {
  return {
    id: "0xabc",
    name: "Test Vault",
    symbol: "TV",
    kind: "protocol",
    status: "open",
    leader: "0x7a3f...e21c",
    description: "",
    aprPct: "10",
    tvlUsd: "1000",
    yourDepositUsd: "0",
    ageDays: 30,
    snapshot: {},
    portfolio,
    followerState: null,
    followers: [],
    leaderFractionPct: "5",
    leaderCommissionPct: "10",
    maxDistributableUsd: "0",
    maxWithdrawableUsd: "0",
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
    relationship: "parent",
    parentVaultAddress: null,
    componentVaultAddresses: [],
  };
}

describe("projectVaultHeroChart", () => {
  const detail = makeDetail([
    {
      range: "week",
      accountValueHistory: [
        { timestamp: 1, value: "100" },
        { timestamp: 2, value: "125" },
      ],
      pnlHistory: [
        { timestamp: 1, value: "0" },
        { timestamp: 2, value: "-25" },
      ],
      volumeUsd: "0",
    },
  ]);
  const personal: VaultPersonalPerformance = {
    portfolio: [
      {
        range: "week",
        accountValueHistory: [{ timestamp: 2, value: "40" }],
        pnlHistory: [
          { timestamp: 1, value: "0" },
          { timestamp: 2, value: "4" },
        ],
        volumeUsd: "0",
      },
    ],
    allTimePnlUsd: "9",
    unrealizedPnlUsd: "3",
  };
  const base = { detail, personalPerformance: personal, range: "week" as const };

  it("vault × pnl：区间末累计 pnl 作 headline，按 pnl 符号着色，喂 pnl 序列", () => {
    const view = projectVaultHeroChart({ ...base, scope: "vault", metric: "pnl" });
    expect(view.pnlUsd).toBe("-25");
    expect(view.accountValueUsd).toBe("125");
    expect(view.hasPerformance).toBe(true);
    expect(view.points.map((point) => point.value)).toEqual(["0", "-25"]);
    expect(view.headlineTone).toBe("negative");
    expect(view.pnlTone).toBe("negative");
    expect(view.chartTone).toBe("negative");
  });

  it("vault × value：headline 中性，曲线语义与区间 pnl 同源", () => {
    const view = projectVaultHeroChart({ ...base, scope: "vault", metric: "value" });
    expect(view.points.map((point) => point.value)).toEqual(["100", "125"]);
    expect(view.headlineTone).toBe("neutral");
    expect(view.pnlTone).toBe("negative");
    expect(view.chartTone).toBe("negative");
  });

  it("personal 视角只读个人 portfolio，不拿 vault 序列顶包", () => {
    const view = projectVaultHeroChart({ ...base, scope: "personal", metric: "pnl" });
    expect(view.pnlUsd).toBe("4");
    expect(view.accountValueUsd).toBe("40");
    expect(view.points.map((point) => point.value)).toEqual(["0", "4"]);
    expect(view.headlineTone).toBe("positive");
  });

  it("personal 无数据（未存入 / 未读回）→ 无值、空序列、中性", () => {
    const view = projectVaultHeroChart({
      ...base,
      personalPerformance: null,
      scope: "personal",
      metric: "pnl",
    });
    expect(view).toEqual({
      pnlUsd: null,
      accountValueUsd: null,
      hasPerformance: false,
      points: [],
      headlineTone: "neutral",
      pnlTone: "neutral",
      chartTone: "neutral",
    });
  });

  it("缺该 range → 无值（不拿别的 range 顶包，SIGLA-568）", () => {
    const view = projectVaultHeroChart({ ...base, range: "day", scope: "vault", metric: "pnl" });
    expect(view.pnlUsd).toBeNull();
    expect(view.hasPerformance).toBe(false);
    expect(view.chartTone).toBe("neutral");
  });

  it("平线的 pnl/value 曲线语义都中性；无 pnl 不拿正 APR 顶包", () => {
    const flat = makeDetail([
      {
        range: "week",
        pnlHistory: [{ timestamp: 1, value: "0" }],
        accountValueHistory: [{ timestamp: 1, value: "100" }],
        volumeUsd: "0",
      },
    ]);
    for (const metric of ["pnl", "value"] as const) {
      expect(
        projectVaultHeroChart({ ...base, detail: flat, scope: "vault", metric }).chartTone,
      ).toBe("neutral");
    }
    const valueOnly = {
      ...flat,
      portfolio: flat.portfolio.map((snapshot) => ({ ...snapshot, pnlHistory: [] })),
    };
    expect(
      projectVaultHeroChart({ ...base, detail: valueOnly, scope: "vault", metric: "value" })
        .chartTone,
    ).toBe("neutral");
  });

  it("空态按所选 metric 判：只有 pnl 序列时 pnl 有图、value 无图", () => {
    const pnlOnly = makeDetail([
      {
        range: "week",
        accountValueHistory: [],
        pnlHistory: [{ timestamp: 2, value: "25" }],
        volumeUsd: "0",
      },
    ]);
    const input = { detail: pnlOnly, personalPerformance: null, range: "week" as const };
    expect(projectVaultHeroChart({ ...input, scope: "vault", metric: "pnl" }).hasPerformance).toBe(
      true,
    );
    expect(
      projectVaultHeroChart({ ...input, scope: "vault", metric: "value" }).hasPerformance,
    ).toBe(false);
  });
});

describe("findVaultDepositorEquity", () => {
  const equity = { vaultAddress: "0xAbC" as never, equityUsd: "5", lockedUntilTimestamp: 0 };
  it("按地址大小写不敏感命中本 vault；无 equities / 未命中 → undefined", () => {
    expect(findVaultDepositorEquity([equity], "0xabc")).toBe(equity);
    expect(findVaultDepositorEquity([equity], "0xdef")).toBeUndefined();
    expect(findVaultDepositorEquity(undefined, "0xabc")).toBeUndefined();
  });
});

describe("vaultDepositLockupDays", () => {
  // https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults/for-vault-depositors-legacy
  // 「HLP has a lock-up period of 4 days. User vaults have a lock-up period of 1 day.」
  it("protocol vault（HLP）4 天，user vault 1 天", () => {
    expect(vaultDepositLockupDays("protocol")).toBe(4);
    expect(vaultDepositLockupDays("user")).toBe(1);
  });
});

describe("availableVaultDetailRanges", () => {
  it("只列真有快照的档位，且按 VAULT_DETAIL_RANGES 顺序（不按 portfolio 顺序）", () => {
    const detail = makeDetail([makeSnapshot("allTime"), makeSnapshot("week")]);
    expect(availableVaultDetailRanges(detail)).toEqual(["week", "allTime"]);
  });

  it("无 portfolio → 空清单", () => {
    expect(availableVaultDetailRanges(makeDetail([]))).toEqual([]);
  });

  it("快照在但两条 history 全空（HL 对全新 vault 就这么返）→ 该档不算可用", () => {
    const emptyHistories = makeDetail([
      { ...makeSnapshot("day"), accountValueHistory: [], pnlHistory: [] },
      makeSnapshot("week"),
    ]);
    expect(availableVaultDetailRanges(emptyHistories)).toEqual(["week"]);
  });

  it("静态兜底 detail（只有 month 一档）→ 仅 month 可用", () => {
    expect(availableVaultDetailRanges(makeDetail([makeSnapshot("month")]))).toEqual(["month"]);
  });
});

describe("latestVaultPnl / latestVaultVolume", () => {
  const detail = makeDetail([makeSnapshot("month")]);

  it("命中该 range → 末值 pnl 与该档 volume", () => {
    expect(latestVaultPnl(detail, "month")).toBe("25");
    expect(latestVaultVolume(detail, "month")).toBe("9");
  });

  it('缺该 range → undefined（不是 "0"，也不回落别的档）', () => {
    for (const range of ["day", "week", "allTime"] as const) {
      expect(latestVaultPnl(detail, range)).toBeUndefined();
      expect(latestVaultVolume(detail, range)).toBeUndefined();
    }
  });
});

function makeSnapshot(range: VaultPortfolioRange): VaultPortfolioSnapshot {
  return {
    range,
    accountValueHistory: [
      { timestamp: 1, value: "100" },
      { timestamp: 2, value: "125" },
    ],
    pnlHistory: [
      { timestamp: 1, value: "0" },
      { timestamp: 2, value: "25" },
    ],
    volumeUsd: "9",
  };
}
