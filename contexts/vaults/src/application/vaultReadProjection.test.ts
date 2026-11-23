import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { VaultDetail, VaultDiscoveryItem } from "../domain/Vault";
import type { RawVaultDetail } from "./vaultDetailMapper";
import {
  loadRawVaultDetail,
  loadVaultPersonalPerformance,
  prepareVaultPersonalPerformanceRead,
  projectVaultDetail,
  type VaultReadRepositories,
} from "./vaultReadProjection";

const VAULT_ADDRESS = asAddress("0x0000000000000000000000000000000000000001");
const USER_ADDRESS = asAddress("0x0000000000000000000000000000000000000002");

function createRepositories(): VaultReadRepositories {
  return {
    info: {
      getVaultDetails: vi.fn(async () => null),
      getVaultLedgerHistory: vi.fn(async () => []),
    },
  };
}

function createDiscoveryItem(id: string = "static-vault"): VaultDiscoveryItem {
  return {
    id,
    name: "Static Vault",
    symbol: "SV",
    kind: "protocol",
    status: "open",
    leader: "leader",
    aprPct: "1",
    tvlUsd: "100",
    yourDepositUsd: "0",
    ageDays: 1,
    description: "",
    snapshot: {},
  };
}

function createDetail(): VaultDetail {
  return {
    ...createDiscoveryItem(VAULT_ADDRESS),
    portfolio: [
      {
        range: "allTime",
        accountValueHistory: [
          { timestamp: 20, value: "100" },
          { timestamp: 30, value: "110" },
        ],
        pnlHistory: [],
        volumeUsd: "0",
      },
    ],
    followerState: {
      user: USER_ADDRESS,
      vaultEquityUsd: "10",
      pnlUsd: "0",
      allTimePnlUsd: "0",
      daysFollowing: 1,
      vaultEntryTime: 10,
      lockupUntil: 0,
    },
    followers: [],
    leaderFractionPct: "0",
    leaderCommissionPct: "0",
    maxDistributableUsd: "0",
    maxWithdrawableUsd: "0",
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
    relationship: "parent",
    parentVaultAddress: null,
    componentVaultAddresses: [],
  };
}

function createRawDetail(overrides: Partial<RawVaultDetail> = {}): RawVaultDetail {
  return {
    name: "HLP Liquidator 2",
    vaultAddress: VAULT_ADDRESS,
    leader: USER_ADDRESS,
    description: "",
    portfolio: [
      [
        "allTime",
        {
          accountValueHistory: [
            [1, "1"],
            [2, "2000000.0"],
          ],
          pnlHistory: [],
          vlm: "0",
        },
      ],
    ],
    apr: 0.10240774,
    followerState: null,
    leaderFraction: 0,
    leaderCommission: 0,
    followers: [],
    maxDistributable: 0,
    maxWithdrawable: 0,
    isClosed: false,
    relationship: { type: "child" },
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
    ...overrides,
  };
}

describe("vault read projection", () => {
  it.each(["normal", "parent", "child"])(
    "%s 详情TVL取allTime末点且显式映射关系，discovery TVL不参与",
    (relationship) => {
      const raw = createRawDetail({ relationship: { type: relationship } });
      for (const discovery of [undefined, [createDiscoveryItem(VAULT_ADDRESS)]])
        expect(projectVaultDetail(raw, discovery)).toMatchObject({
          relationship,
          parentVaultAddress: relationship === "child" ? USER_ADDRESS : null,
          tvlUsd: "2000000",
        });
    },
  );

  it("child无合法leader不生成parent链接，未知关系按normal；kind锁期语义保留", () => {
    expect(projectVaultDetail(createRawDetail({ leader: "invalid" }), undefined)).toMatchObject({
      relationship: "child",
      parentVaultAddress: null,
      kind: "user",
    });
    expect(
      projectVaultDetail(createRawDetail({ relationship: { type: "unknown" } }), undefined),
    ).toMatchObject({
      relationship: "normal",
      parentVaultAddress: null,
    });
  });

  it("TVL取最后allTime账户价值而非day/max点，超安全整数小数全程精确保留", () => {
    const raw = createRawDetail({
      portfolio: [
        [
          "allTime",
          {
            accountValueHistory: [
              [1, "9007199254740994"],
              [2, "9007199254740993.123456789012345678"],
            ],
            pnlHistory: [],
            vlm: "0",
          },
        ],
        ["day", { accountValueHistory: [[2, "2"]], pnlHistory: [], vlm: "0" }],
      ],
    });
    expect(projectVaultDetail(raw, [createDiscoveryItem(VAULT_ADDRESS)])?.tvlUsd).toBe(
      "9007199254740993.123456789012345678",
    );
  });

  it.each([undefined, "-1", "abc", "NaN", "Infinity"])(
    "allTime末点%s为无值，不能回落discovery或伪零",
    (value) => {
      const raw = createRawDetail({
        portfolio: [
          [
            "allTime",
            {
              accountValueHistory: value === undefined ? [] : [[1, value]],
              pnlHistory: [],
              vlm: "0",
            },
          ],
        ],
      });
      expect(projectVaultDetail(raw, [createDiscoveryItem(VAULT_ADDRESS)])?.tvlUsd).toBeNull();
    },
  );

  it("缺allTime与空portfolio无TVL，真实零保留", () => {
    expect(
      projectVaultDetail(createRawDetail({ portfolio: [] }), [createDiscoveryItem(VAULT_ADDRESS)])
        ?.tvlUsd,
    ).toBeNull();
    expect(
      projectVaultDetail(
        createRawDetail({
          portfolio: [["day", { accountValueHistory: [[1, "2"]], pnlHistory: [], vlm: "0" }]],
        }),
        undefined,
      )?.tvlUsd,
    ).toBeNull();
    expect(
      projectVaultDetail(
        createRawDetail({
          portfolio: [["allTime", { accountValueHistory: [[1, "0.0"]], pnlHistory: [], vlm: "0" }]],
        }),
        undefined,
      )?.tvlUsd,
    ).toBe("0");
  });
  it("非地址详情返回 null，不调用 live repository", async () => {
    const repositories = createRepositories();

    const result = await loadRawVaultDetail(repositories, "hlp", USER_ADDRESS);

    expect(result).toBeNull();
    expect(repositories.info.getVaultDetails).not.toHaveBeenCalled();
  });

  it("Parent Vault 详情解码出 Component Vault 地址，坏条目跳过；普通 vault 为空", () => {
    const component = "0x010461c14e146ac35fe42271bdc1134ee31c703a";
    const rawDetail = {
      name: "Hyperliquidity Provider (HLP)",
      vaultAddress: VAULT_ADDRESS,
      leader: USER_ADDRESS,
      description: "",
      portfolio: [],
      apr: 0.1,
      followerState: null,
      leaderFraction: 0,
      leaderCommission: 0,
      followers: [],
      maxDistributable: 0,
      maxWithdrawable: 0,
      isClosed: false,
      relationship: { type: "parent", data: { childAddresses: [component, "not-an-address"] } },
      allowDeposits: true,
      alwaysCloseOnWithdraw: false,
    };
    const parent = projectVaultDetail(rawDetail, undefined);
    expect(parent?.componentVaultAddresses).toEqual([component]);

    const normal = projectVaultDetail(
      { ...rawDetail, relationship: { type: "normal" } },
      undefined,
    );
    expect(normal?.componentVaultAddresses).toEqual([]);
  });

  it("缺portfolio时TVL无值，age仍取discovery；详情不存在返回null", () => {
    const rawDetail = {
      name: "Static Vault",
      vaultAddress: VAULT_ADDRESS,
      leader: USER_ADDRESS,
      description: "",
      portfolio: [],
      apr: 0.1,
      followerState: null,
      leaderFraction: 0,
      leaderCommission: 0,
      followers: [],
      maxDistributable: 0,
      maxWithdrawable: 0,
      isClosed: false,
      relationship: { type: "normal" },
      allowDeposits: true,
      alwaysCloseOnWithdraw: false,
    };

    expect(projectVaultDetail(rawDetail, undefined)).toMatchObject({ tvlUsd: null, ageDays: null });
    expect(projectVaultDetail(rawDetail, [createDiscoveryItem("other")])).toMatchObject({
      tvlUsd: null,
      ageDays: null,
    });
    expect(
      projectVaultDetail(rawDetail, [createDiscoveryItem(VAULT_ADDRESS.toUpperCase())]),
    ).toMatchObject({ tvlUsd: null, ageDays: 1 });
    expect(projectVaultDetail(null, [createDiscoveryItem(VAULT_ADDRESS)])).toBeNull();
  });

  it("yourDepositUsd 以 detail 自带 followerState 为准，discovery 只在没有 followerState 时兜底（SIGLA-1299）", () => {
    const rawDetailBase = {
      name: "Static Vault",
      vaultAddress: VAULT_ADDRESS,
      leader: USER_ADDRESS,
      description: "",
      portfolio: [],
      apr: 0.1,
      leaderFraction: 0,
      leaderCommission: 0,
      followers: [],
      maxDistributable: 0,
      maxWithdrawable: 0,
      isClosed: false,
      relationship: { type: "normal" },
      allowDeposits: true,
      alwaysCloseOnWithdraw: false,
    };
    const discoveryWithStaleEquity = {
      ...createDiscoveryItem(VAULT_ADDRESS),
      yourDepositUsd: "999",
    };

    const withFollower = {
      ...rawDetailBase,
      followerState: {
        user: USER_ADDRESS,
        vaultEquity: "42",
        pnl: "0",
        allTimePnl: "0",
        daysFollowing: 1,
        vaultEntryTime: 0,
        lockupUntil: 0,
      },
    };
    expect(projectVaultDetail(withFollower, [discoveryWithStaleEquity])).toMatchObject({
      yourDepositUsd: "42",
    });

    const withoutFollower = { ...rawDetailBase, followerState: null };
    expect(projectVaultDetail(withoutFollower, [discoveryWithStaleEquity])).toMatchObject({
      yourDepositUsd: "999",
    });
  });

  it("一次准备 history identity，并用同一起点并发读取双方 ledger", async () => {
    const repositories = createRepositories();
    const plan = prepareVaultPersonalPerformanceRead(createDetail(), USER_ADDRESS);
    expect(plan).toMatchObject({
      vaultAddress: VAULT_ADDRESS,
      startTime: 10,
      enabled: true,
      request: { user: USER_ADDRESS, vaultAddress: VAULT_ADDRESS, startTime: 10 },
    });
    if (!plan.request) throw new Error("expected performance request");

    await loadVaultPersonalPerformance(repositories, plan.request);

    expect(repositories.info.getVaultLedgerHistory).toHaveBeenNthCalledWith(1, USER_ADDRESS, 10);
    expect(repositories.info.getVaultLedgerHistory).toHaveBeenNthCalledWith(2, VAULT_ADDRESS, 10);
  });

  it("无 follower 时保留 disabled query identity，显式读取仍返回 N/A", async () => {
    const repositories = createRepositories();
    const detail = { ...createDetail(), followerState: null };
    const plan = prepareVaultPersonalPerformanceRead(detail, USER_ADDRESS);

    expect(plan).toMatchObject({
      vaultAddress: VAULT_ADDRESS,
      startTime: 20,
      enabled: false,
    });
    if (!plan.request) throw new Error("expected disabled read request");
    await expect(loadVaultPersonalPerformance(repositories, plan.request)).resolves.toBeNull();
  });
});
