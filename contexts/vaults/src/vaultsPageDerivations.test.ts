// web / mobile Vaults 页共用的页面派生（SIGLA-1049）：壳经 `/shell` 纯投影消费，这里直接断言源头纯函数。
import { describe, expect, it } from "vitest";

import { canDepositIntoVault, resolveVaultDetailRange } from "./application/vaultDetail";
import {
  nextVaultSort,
  toggleVaultFilter,
  VAULT_DEFAULT_FILTERS,
  VAULT_DEFAULT_SORT,
} from "./application/vaultDiscovery";
import type { VaultDetail, VaultPortfolioRange, VaultPortfolioSnapshot } from "./domain/Vault";

function snapshot(range: VaultPortfolioRange, points = 2): VaultPortfolioSnapshot {
  const history = Array.from({ length: points }, (_, index) => ({
    timestamp: index,
    value: String(index),
  }));
  return { range, accountValueHistory: history, pnlHistory: history, volumeUsd: "0" };
}

function detailWith(portfolio: readonly VaultPortfolioSnapshot[]): VaultDetail {
  return {
    id: "0xabc",
    name: "Test Vault",
    symbol: "TV",
    kind: "user",
    status: "open",
    leader: "0x1",
    description: "",
    aprPct: "0",
    tvlUsd: "0",
    yourDepositUsd: "0",
    ageDays: 1,
    snapshot: {},
    portfolio,
    followerState: null,
    followers: [],
    leaderFractionPct: "0",
    leaderCommissionPct: "0",
    maxDistributableUsd: "0",
    maxWithdrawableUsd: "0",
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
    relationship: "normal",
    parentVaultAddress: null,
    componentVaultAddresses: [],
  };
}

describe("canDepositIntoVault", () => {
  it.each([
    ["open", true, true],
    ["open", false, false],
    ["closed", true, false],
    ["closed", false, false],
  ] as const)("status=%s allowDeposits=%s → %s", (status, allowDeposits, expected) => {
    expect(canDepositIntoVault({ status, allowDeposits })).toBe(expected);
  });
});

describe("toggleVaultFilter", () => {
  it("默认 Leading / Deposited / Others，Closed 不在内", () => {
    expect(VAULT_DEFAULT_FILTERS).toEqual(["leading", "deposited", "others"]);
  });

  it("已勾选则移除，未勾选则追加到末尾", () => {
    expect(toggleVaultFilter(VAULT_DEFAULT_FILTERS, "deposited")).toEqual(["leading", "others"]);
    expect(toggleVaultFilter(["others"], "closed")).toEqual(["others", "closed"]);
    expect(toggleVaultFilter(["closed"], "closed")).toEqual([]);
  });
});

describe("nextVaultSort", () => {
  it("默认按 TVL 降序", () => {
    expect(VAULT_DEFAULT_SORT).toEqual({ key: "tvl", direction: "desc" });
  });

  it("换列从 asc 起，同列 asc ↔ desc 往返", () => {
    const apr = nextVaultSort(VAULT_DEFAULT_SORT, "apr");
    expect(apr).toEqual({ key: "apr", direction: "asc" });
    expect(nextVaultSort(apr, "apr")).toEqual({ key: "apr", direction: "desc" });
    expect(nextVaultSort({ key: "apr", direction: "desc" }, "apr")).toEqual({
      key: "apr",
      direction: "asc",
    });
    // 默认 TVL 是 desc，再点同列回 asc。
    expect(nextVaultSort(VAULT_DEFAULT_SORT, "tvl")).toEqual({ key: "tvl", direction: "asc" });
  });
});

describe("resolveVaultDetailRange", () => {
  it("偏好档有数据就用偏好档", () => {
    const detail = detailWith([snapshot("week"), snapshot("month")]);
    expect(resolveVaultDetailRange(detail, "week")).toBe("week");
  });

  it("偏好档缺数据（含空 history）落到第一个可用档，不拿别的档顶包标成偏好档", () => {
    const detail = detailWith([snapshot("day", 0), snapshot("month"), snapshot("allTime")]);
    expect(resolveVaultDetailRange(detail, "day")).toBe("month");
  });

  it("全都没有数据时保持偏好档（壳层走空态）", () => {
    expect(resolveVaultDetailRange(detailWith([]), "allTime")).toBe("allTime");
  });
});
