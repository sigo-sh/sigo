import { describe, expect, it } from "vitest";

import type { VaultDiscoveryItem } from "../domain/Vault";
import {
  classifyVault,
  filterVaults,
  formatVaultUsd,
  paginateVaults,
  sortVaults,
  sumVaultTvlUsd,
  toggleVaultFilter,
  vaultSnapshotForRange,
} from "./vaultDiscovery";
import { mapVaultDiscoveryItems, type VaultStatsRow } from "./vaultDiscoveryMapper";

const vaults: readonly VaultDiscoveryItem[] = [
  {
    id: "leading",
    name: "Alpha Momentum",
    symbol: "AM",
    kind: "user",
    status: "open",
    leader: "0x7a3f...e21c",
    aprPct: "42.7",
    tvlUsd: "0.1",
    yourDepositUsd: "0",
    ageDays: 10,
    description: "",
    snapshot: { month: ["1", "2", "3", "4", "5", "6"] },
  },
  {
    id: "deposited",
    name: "Delta Neutral Yield",
    symbol: "DN",
    kind: "user",
    status: "open",
    leader: "0x19c2...9f04",
    aprPct: "11.2",
    tvlUsd: "0.2",
    yourDepositUsd: "0.3",
    ageDays: 20,
    description: "",
    snapshot: { month: ["1", "2", "3", "4", "5", "6"] },
  },
  {
    id: "other",
    name: "Crazy Franck",
    symbol: "CF",
    kind: "user",
    status: "open",
    leader: "0x8401...8c46",
    aprPct: "181.38",
    tvlUsd: "115455617.91",
    yourDepositUsd: "0",
    ageDays: 30,
    description: "",
    snapshot: { month: ["1", "2", "3", "4", "5", "6"] },
  },
  {
    id: "closed",
    name: "Closed Vault",
    symbol: "CV",
    kind: "user",
    status: "closed",
    leader: "0x0000...0000",
    aprPct: "0",
    tvlUsd: "10",
    yourDepositUsd: "10",
    ageDays: 40,
    description: "",
    snapshot: { month: ["1", "2", "3", "4", "5", "6"] },
  },
];

describe("vaultDiscovery", () => {
  it("原始正权益组恒前，dust 未显示满一分也优先于高 TVL 零权益行", () => {
    const sorted = sortVaults(
      [{ ...vaults[1]!, yourDepositUsd: "0.0000001" }, vaults[2]!, vaults[3]!, vaults[0]!],
      { key: "tvl", direction: "desc", range: "month" },
    );
    expect(sorted.map((vault) => vault.id)).toEqual(["closed", "deposited", "other", "leading"]);
  });

  it("重新勾选 Leading 后摘要仍按固定分类顺序", () => {
    expect(toggleVaultFilter(["deposited", "others", "closed"], "leading")).toEqual([
      "leading",
      "deposited",
      "others",
      "closed",
    ]);
  });

  it("classifies visible vault filters in priority order", () => {
    expect(classifyVault(vaults[0]!)).toBe("leading");
    expect(classifyVault(vaults[1]!)).toBe("deposited");
    expect(classifyVault(vaults[2]!)).toBe("others");
    expect(classifyVault(vaults[3]!)).toBe("closed");
  });

  it("filters by active category and search query", () => {
    const result = filterVaults(vaults, {
      searchQuery: "delta",
      activeFilters: ["deposited", "others"],
    });

    expect(result.map((vault) => vault.id)).toEqual(["deposited"]);
  });

  it.each([
    ["vault", ["closed", "deposited", "leading", "other"]],
    ["leader", ["closed", "deposited", "leading", "other"]],
    ["apr", ["closed", "deposited", "leading", "other"]],
    ["tvl", ["deposited", "closed", "leading", "other"]],
    ["yourDeposit", ["deposited", "closed", "leading", "other"]],
    ["age", ["deposited", "closed", "leading", "other"]],
    ["snapshot", ["closed", "deposited", "leading", "other"]],
  ] as const)("sorts all %s values ascending before pagination", (key, expectedIds) => {
    const sorted = sortVaults(vaults, { key, direction: "asc", range: "month" });
    const page = paginateVaults(sorted, 99, 2);

    expect(sorted.map((vault) => vault.id)).toEqual(expectedIds);
    expect(page.pageIndex).toBe(1);
    expect(page.from).toBe(3);
    expect(page.to).toBe(4);
    expect(page.pageCount).toBe(2);
  });

  it.each([
    ["vault", ["deposited", "closed", "other", "leading"]],
    ["leader", ["deposited", "closed", "other", "leading"]],
    ["apr", ["deposited", "closed", "other", "leading"]],
    ["tvl", ["closed", "deposited", "other", "leading"]],
    ["yourDeposit", ["closed", "deposited", "leading", "other"]],
    ["age", ["closed", "deposited", "other", "leading"]],
    ["snapshot", ["closed", "deposited", "leading", "other"]],
  ] as const)("%s 降序也保持正权益组先行，组内保留列比较和 tie 规则", (key, expectedIds) => {
    expect(
      sortVaults(vaults, { key, direction: "desc", range: "month" }).map((vault) => vault.id),
    ).toEqual(expectedIds);
  });

  it("领投行的正权益也优先，零值和负值不加入正权益组", () => {
    expect(
      sortVaults(
        [
          { ...vaults[0]!, yourDepositUsd: "0.1" },
          { ...vaults[1]!, yourDepositUsd: "-1" },
          vaults[2]!,
        ],
        { key: "tvl", direction: "desc", range: "month" },
      ).map((vault) => vault.id),
    ).toEqual(["leading", "other", "deposited"]);
  });

  it("sorts numeric strings descending with BigNumber instead of lexicographically", () => {
    const sorted = sortVaults(vaults, { key: "tvl", direction: "desc", range: "month" });

    expect(sorted.map((vault) => vault.id)).toEqual(["closed", "deposited", "other", "leading"]);
  });

  it("sorts Snapshot by the selected range's first-to-last BigNumber change, reading that range's own series", () => {
    const snapshotVaults = [
      { ...vaults[0]!, snapshot: { week: ["0", "100"], allTime: ["0", "1"] } },
      { ...vaults[1]!, yourDepositUsd: "0", snapshot: { week: ["0", "1"], allTime: ["0", "100"] } },
    ];

    expect(
      sortVaults(snapshotVaults, {
        key: "snapshot",
        direction: "asc",
        range: "week",
      }).map((vault) => vault.id),
    ).toEqual(["deposited", "leading"]);
    expect(
      sortVaults(snapshotVaults, {
        key: "snapshot",
        direction: "asc",
        range: "allTime",
      }).map((vault) => vault.id),
    ).toEqual(["leading", "deposited"]);
  });

  it("sorts Snapshot by the 24h (day) range same as any other range (SIGLA-1296)", () => {
    const snapshotVaults = [
      { ...vaults[0]!, snapshot: { day: ["0", "100"] } },
      { ...vaults[1]!, snapshot: { day: ["0", "1"] } },
    ];

    expect(
      sortVaults(snapshotVaults, {
        key: "snapshot",
        direction: "asc",
        range: "day",
      }).map((vault) => vault.id),
    ).toEqual(["deposited", "leading"]);
  });

  it("排序时缺档的 range 视为 0 变化，不回落到别的 range", () => {
    const snapshotVaults = [
      { ...vaults[0]!, snapshot: { month: ["0", "100"] } },
      { ...vaults[1]!, yourDepositUsd: "0", snapshot: { week: ["0", "1"] } },
    ];

    expect(
      sortVaults(snapshotVaults, {
        key: "snapshot",
        direction: "asc",
        range: "week",
      }).map((vault) => vault.id),
    ).toEqual(["leading", "deposited"]);
  });

  it("sums TVL with BigNumber precision", () => {
    const total = sumVaultTvlUsd(vaults.slice(0, 3));

    expect(formatVaultUsd(total, 2)).toBe("$115,455,618.21");
  });

  it.each(["-0", "-0.004"])("把舍入后为零的 %s 归一为无符号金额", (value) => {
    expect(formatVaultUsd(value, 2)).toBe("$0.00");
  });

  it("取所选 range 的原始序列，不切片冒充其余 range", () => {
    const snapshot: VaultDiscoveryItem["snapshot"] = {
      week: ["1", "2", "3", "4", "5", "6", "7", "8"],
      month: Array.from({ length: 20 }, (_, index) => String(index + 1)),
    };

    expect(vaultSnapshotForRange(snapshot, "week")).toEqual(snapshot.week);
    expect(vaultSnapshotForRange(snapshot, "month")).toEqual(snapshot.month);
  });

  it("某 range 缺失即空序列，不回落到别的 range（SIGLA-568 口径）", () => {
    const snapshot: VaultDiscoveryItem["snapshot"] = { month: ["1", "2", "3"] };

    expect(vaultSnapshotForRange(snapshot, "week")).toEqual([]);
    expect(vaultSnapshotForRange(snapshot, "allTime")).toEqual([]);
  });

  it("maps HL stats rows and user equities into discovery items, preserving every pnls range (SIGLA-1295)", () => {
    const statsRows: readonly VaultStatsRow[] = [
      {
        apr: 1.2345,
        pnls: [
          ["day", ["99", "100"]],
          ["week", ["90", "95", "100"]],
          ["month", ["100", "101", "103"]],
          ["allTime", ["0", "50", "103"]],
        ],
        summary: {
          name: "Hyperliquidity Provider (HLP)",
          vaultAddress: "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
          leader: "0x677d831aef5328190852e24f13c46cac05f984e7",
          tvl: "277281588.6305760145",
          isClosed: false,
          relationship: { type: "parent" },
          createTimeMillis: 1_700_000_000_000,
        },
      },
      {
        apr: -0.0174,
        pnls: [["week", ["100", "99"]]],
        summary: {
          name: "Growi HF",
          vaultAddress: "0x0000000000000000000000000000000000000001",
          leader: "0x0000000000000000000000000000000000000002",
          tvl: "8418615.29",
          isClosed: true,
          relationship: { type: "normal" },
          createTimeMillis: 1_699_913_600_000,
        },
      },
    ];

    const result = mapVaultDiscoveryItems(
      statsRows,
      [
        {
          vaultAddress: "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
          equityUsd: "12.34",
          lockedUntilTimestamp: 0,
        },
      ],
      1_700_086_400_000,
    );

    expect(result[0]).toMatchObject({
      id: "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
      symbol: "HLP",
      kind: "protocol",
      status: "open",
      aprPct: "123.45",
      yourDepositUsd: "12.34",
      ageDays: 1,
      snapshot: {
        day: ["99", "100"],
        week: ["90", "95", "100"],
        month: ["100", "101", "103"],
        allTime: ["0", "50", "103"],
      },
    });
    expect(result[1]).toMatchObject({
      symbol: "GH",
      kind: "user",
      status: "closed",
      aprPct: "-1.74",
      yourDepositUsd: "0",
      ageDays: 2,
      snapshot: { week: ["100", "99"] },
    });
  });

  it("should exclude child vaults from discovery rows and total TVL when stats include child relationships", () => {
    const statsRows: readonly VaultStatsRow[] = [
      {
        apr: 0.1,
        pnls: [],
        summary: {
          name: "Hyperliquidity Provider (HLP)",
          vaultAddress: "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
          leader: "0x677d831aef5328190852e24f13c46cac05f984e7",
          tvl: "116318372.25",
          isClosed: false,
          relationship: { type: "parent" },
          createTimeMillis: 1_700_000_000_000,
        },
      },
      {
        apr: 0.2,
        pnls: [],
        summary: {
          name: "HLP Strategy A",
          vaultAddress: "0x010461c14e146ac35fe42271bdc1134ee31c703a",
          leader: "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
          tvl: "78360613.29",
          isClosed: false,
          relationship: { type: "child" },
          createTimeMillis: 1_700_000_000_000,
        },
      },
      {
        apr: 0.3,
        pnls: [],
        summary: {
          name: "User Vault",
          vaultAddress: "0x0000000000000000000000000000000000000001",
          leader: "0x0000000000000000000000000000000000000002",
          tvl: "0.05",
          isClosed: false,
          relationship: { type: "normal" },
          createTimeMillis: 1_700_000_000_000,
        },
      },
    ];

    const result = mapVaultDiscoveryItems(statsRows, [], 1_700_086_400_000);

    expect(result.map((vault) => vault.name)).toEqual([
      "Hyperliquidity Provider (HLP)",
      "User Vault",
    ]);
    expect(sumVaultTvlUsd(result)).toBe("116318372.3");
  });
});
