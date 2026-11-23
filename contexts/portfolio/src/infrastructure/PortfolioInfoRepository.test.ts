import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_NUMBER_FORMAT, numberFormatConfig, type Address } from "@sigla/shared-kernel";

import type { UsdcBridgeContext } from "../domain/calculators/PortfolioTransferClassifier";
import { PortfolioInfoRepository, type PortfolioInfoClient } from "./PortfolioInfoRepository";

const USER = "0x0000000000000000000000000000000000000000" as Address;
const NOW = 1_800_000_000_000;
const NO_BRIDGE: UsdcBridgeContext = { evmContractAddress: null };

describe("PortfolioInfoRepository", () => {
  it("把 HL portfolio 历史响应映射为 PortfolioHistorySnapshot", async () => {
    const client: PortfolioInfoClient = {
      portfolio: async () => [
        [
          "day",
          {
            accountValueHistory: [
              [1000, "1.25"],
              [2000, "bad-value"],
            ],
            pnlHistory: [[1000, "-0.5"]],
            vlm: "12.75",
          },
        ],
        [
          "week",
          {
            accountValueHistory: [[3000, "2"]],
            pnlHistory: [[3000, "0.1"]],
            vlm: "",
          },
        ],
      ],
      userNonFundingLedgerUpdates: async () => [],
    };

    const history = await new PortfolioInfoRepository(client).getPortfolioHistory(USER);

    expect(history).toEqual([
      {
        range: "day",
        accountValueHistory: [
          { timestamp: 1000, value: "1.25" },
          { timestamp: 2000, value: "0" },
        ],
        pnlHistory: [{ timestamp: 1000, value: "-0.5" }],
        volumeUsdc: "12.75",
      },
      {
        range: "week",
        accountValueHistory: [{ timestamp: 3000, value: "2" }],
        pnlHistory: [{ timestamp: 3000, value: "0.1" }],
        volumeUsdc: "0",
      },
    ]);
  });

  it("未知 ledger delta 类型安全丢弃，不抛错（同官方 Ese 的 `funding` 等未知类型）", async () => {
    const client: PortfolioInfoClient = {
      portfolio: async () => [],
      userNonFundingLedgerUpdates: async () => [
        { time: 1000, hash: "0xunknown", delta: { type: "someFutureDeltaType" } },
      ],
    };

    const { transfers } = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      NO_BRIDGE,
    );

    expect(transfers).toEqual([]);
  });

  it("borrowLend 四种 operation 现已出转账行（SIGLA-1286，推翻此前「不进转账」的裁决）", async () => {
    const client: PortfolioInfoClient = {
      portfolio: async () => [],
      userNonFundingLedgerUpdates: async () => [
        {
          time: 3000,
          hash: "0xoperation",
          delta: {
            type: "borrowLend",
            token: "USDC",
            operation: "supply",
            amount: "100",
            interestAmount: "0.0",
          },
        },
        {
          time: 2000,
          hash: "0xdeposit",
          delta: { type: "deposit", usdc: "500" },
        },
        {
          time: 1500,
          hash: "0xsend",
          delta: {
            type: "send",
            user: USER,
            destination: "0x00000000000000000000000000000000000000bb",
            sourceDex: "",
            destinationDex: "",
            token: "HYPE",
            amount: "2",
            usdcValue: "80",
            fee: "0.05",
            feeToken: "HYPE",
          },
        },
        {
          time: 1000,
          hash: "0xwithdraw",
          delta: { type: "withdraw", usdc: "125", fee: "1" },
        },
      ],
    };

    const transferHistory = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      NO_BRIDGE,
    );

    expect(transferHistory.transfers).toEqual([
      {
        id: "3000-0xoperation-borrowLend",
        time: 3000,
        status: "completed",
        action: "earnSupply",
        actionKind: "transfer",
        source: "trading",
        destination: "earn",
        amount: "-100",
        asset: "USDC",
        counterpartyAddress: null,
        fee: "0",
        hash: "0xoperation",
        feeAmount: null,
        feeAsset: "USDC",
        bridgeExplorerTxUrl: null,
      },
      {
        id: "2000-0xdeposit-deposit",
        time: 2000,
        status: "completed",
        action: "deposit",
        actionKind: "deposit",
        source: "arbitrum",
        destination: "trading",
        amount: "500",
        asset: "USDC",
        counterpartyAddress: null,
        fee: "0",
        hash: "0xdeposit",
        feeAmount: null,
        feeAsset: "USDC",
        bridgeExplorerTxUrl: null,
      },
      {
        id: "1500-0xsend-send",
        time: 1500,
        status: "completed",
        action: "send",
        actionKind: "transfer",
        source: "trading",
        destination: "trading",
        amount: "-2",
        asset: "HYPE",
        counterpartyAddress: "0x00000000000000000000000000000000000000bb",
        fee: "0.05 HYPE",
        hash: "0xsend",
        feeAmount: "0.05",
        feeAsset: "HYPE",
        bridgeExplorerTxUrl: null,
      },
      {
        id: "1000-0xwithdraw-withdraw",
        time: 1000,
        status: "completed",
        action: "withdrawal",
        actionKind: "withdrawal",
        source: "trading",
        destination: "arbitrum",
        amount: "-125",
        asset: "USDC",
        counterpartyAddress: null,
        fee: "1",
        hash: "0xwithdraw",
        feeAmount: "1",
        feeAsset: "USDC",
        bridgeExplorerTxUrl: null,
      },
    ]);
  });

  it("点对点转账（usdSend / spotSend / 子账户划转）一律归 transfer 动作类（SIGLA-1286 改三档划分）", async () => {
    const PEER = "0x00000000000000000000000000000000000000bb" as Address;
    const client: PortfolioInfoClient = {
      portfolio: async () => [],
      userNonFundingLedgerUpdates: async () => [
        {
          time: 3000,
          hash: "0xinternal",
          delta: { type: "internalTransfer", usdc: "10", user: PEER, destination: USER, fee: "0" },
        },
        {
          time: 2000,
          hash: "0xspot",
          delta: {
            type: "spotTransfer",
            token: "HYPE",
            amount: "1",
            usdcValue: "40",
            user: USER,
            destination: PEER,
            fee: "0",
            feeToken: "HYPE",
          },
        },
        {
          time: 1000,
          hash: "0xsub",
          delta: { type: "subAccountTransfer", usdc: "5", user: USER, destination: PEER },
        },
      ],
    };

    const { transfers } = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      NO_BRIDGE,
    );

    expect(transfers.map(({ action, actionKind }) => ({ action, actionKind }))).toEqual([
      { action: "send", actionKind: "transfer" },
      { action: "send", actionKind: "transfer" },
      { action: "subAccountTransfer", actionKind: "transfer" },
    ]);
  });

  it("vaultWithdraw 带 commission 拆成两行（原行 + 合成 vaultLeaderCommission，SIGLA-1286）", async () => {
    const client: PortfolioInfoClient = {
      portfolio: async () => [],
      userNonFundingLedgerUpdates: async () => [
        {
          time: 5000,
          hash: "0xvaultwithdraw",
          delta: {
            type: "vaultWithdraw",
            vault: "0xvault",
            user: USER,
            usdc: "5",
            netWithdrawnUsd: "5",
            commission: "0.01",
          },
        },
      ],
    };

    const { transfers } = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      NO_BRIDGE,
    );

    expect(transfers).toEqual([
      expect.objectContaining({
        id: "5000-0xvaultwithdraw-vaultWithdraw",
        time: 5000,
        action: "vaultWithdrawal",
        amount: "5.01",
      }),
      expect.objectContaining({
        id: "4990-0xvaultwithdraw-vaultLeaderCommission",
        time: 4990,
        action: "vaultCommission",
        amount: "-0.01",
      }),
    ]);
  });

  it("0.000001 USDC send 从 USDC evmContract 入账 → Deposit（取代假零 +$0.00，AC 2）", async () => {
    const EVM_CONTRACT = "0x0b8000000000000000000000000000000000c206" as Address;
    const client: PortfolioInfoClient = {
      portfolio: async () => [],
      userNonFundingLedgerUpdates: async () => [
        {
          time: 1000,
          hash: "0xdustsend",
          delta: {
            type: "send",
            user: EVM_CONTRACT,
            destination: USER,
            sourceDex: "",
            destinationDex: "",
            token: "USDC",
            amount: "0.000001",
            usdcValue: "0.000001",
            fee: "0",
            feeToken: "",
          },
        },
      ],
    };

    const { transfers } = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      { evmContractAddress: EVM_CONTRACT },
    );

    expect(transfers[0]).toMatchObject({ action: "deposit", amount: "0.000001", asset: "USDC" });
  });
});

describe("非 USDC 费用展示跟数字格式偏好（SIGLA-1279）", () => {
  afterEach(() => numberFormatConfig.set(DEFAULT_NUMBER_FORMAT));

  it("`1.234,56` 档：send 的非 USDC fee 字段小数点/千分位随偏好换", async () => {
    numberFormatConfig.set("1.234,56");
    const PEER = "0x00000000000000000000000000000000000000bb" as Address;
    const client: PortfolioInfoClient = {
      portfolio: async () => [],
      userNonFundingLedgerUpdates: async () => [
        {
          time: 1000,
          hash: "0xsend",
          delta: {
            type: "send",
            user: USER,
            destination: PEER,
            sourceDex: "",
            destinationDex: "",
            token: "HYPE",
            amount: "2",
            usdcValue: "80",
            fee: "1234.5",
            feeToken: "HYPE",
          },
        },
      ],
    };

    const { transfers } = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      { evmContractAddress: null },
    );

    expect(transfers[0]?.fee).toBe("1.234,5 HYPE");
  });
});

describe("PortfolioInfoRepository.getTransferHistory 全量分页（SIGLA-1287，推翻 90 天窗口）", () => {
  const LEDGER_PAGE_SIZE = 2000;
  /** 每个时刻 3 条不同 hash 的 deposit（模拟同一时刻多条 wire 记录），跨满页边界时必被切开。 */
  const GROUP_SIZE = 3;

  interface WireDeposit {
    readonly time: number;
    readonly hash: string;
    readonly delta: { readonly type: "deposit"; readonly usdc: string };
  }

  function groupedDeposits(groupCount: number): WireDeposit[] {
    const rows: WireDeposit[] = [];
    for (let g = 0; g < groupCount; g += 1) {
      for (let i = 0; i < GROUP_SIZE; i += 1) {
        rows.push({
          time: g,
          hash: `0x${String(g)}-${String(i)}`,
          delta: { type: "deposit", usdc: "1" },
        });
      }
    }
    return rows;
  }

  /** 按 HL 语义模拟 `userNonFundingLedgerUpdates`：[startTime, endTime] 闭区间、升序、单次至多 2000 条。 */
  function fakeLedger(source: readonly WireDeposit[]) {
    return vi.fn(({ startTime = 0, endTime }: { startTime?: number; endTime?: number | null }) =>
      Promise.resolve(
        source
          .filter((row) => row.time >= startTime && row.time <= (endTime ?? Infinity))
          .slice(0, LEDGER_PAGE_SIZE),
      ),
    );
  }

  it("正向按 2000 条/段读到全部：跨段续读不丢不重，空尾段终止", async () => {
    // 1500 组 × 3 条 = 4500 行，远超一页，且页尾总被切在某个时刻中间
    const source = groupedDeposits(1500);
    const userNonFundingLedgerUpdates = fakeLedger(source);
    const client: PortfolioInfoClient = { portfolio: async () => [], userNonFundingLedgerUpdates };

    const { transfers } = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      NO_BRIDGE,
    );

    expect(transfers).toHaveLength(source.length);
    const ids = transfers.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(userNonFundingLedgerUpdates.mock.calls.length).toBeGreaterThan(1);
    // 每次请求都从 0 或上段末条时间起
    const starts = userNonFundingLedgerUpdates.mock.calls.map(([arg]) => arg.startTime);
    expect(starts[0]).toBe(0);
    expect(starts.slice(1).every((t) => t !== undefined && t > 0)).toBe(true);
  });

  it("页尾同一时刻被 2000 条上限切开的那批不丢（从末条时间本身续读，不按 +1 漏行）", async () => {
    const source = groupedDeposits(1500);
    const client: PortfolioInfoClient = {
      portfolio: async () => [],
      userNonFundingLedgerUpdates: fakeLedger(source),
    };

    const { transfers } = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      NO_BRIDGE,
    );

    const countByTime = new Map<number, number>();
    for (const t of transfers) countByTime.set(t.time, (countByTime.get(t.time) ?? 0) + 1);
    expect(countByTime.size).toBe(1500);
    for (const count of countByTime.values()) expect(count).toBe(GROUP_SIZE);
  });

  it("不满一页：一次请求即止（空尾段终止，不额外轮询）", async () => {
    const userNonFundingLedgerUpdates = fakeLedger(groupedDeposits(10));
    const client: PortfolioInfoClient = { portfolio: async () => [], userNonFundingLedgerUpdates };

    await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(USER, NO_BRIDGE);

    expect(userNonFundingLedgerUpdates).toHaveBeenCalledTimes(1);
  });

  it("读到 90 天前的记录（不再被旧窗口截断）", async () => {
    const oldTime = NOW - 200 * 24 * 60 * 60 * 1000;
    const source: WireDeposit[] = [
      { time: oldTime, hash: "0xold", delta: { type: "deposit", usdc: "1" } },
      ...groupedDeposits(1),
    ];
    const client: PortfolioInfoClient = {
      portfolio: async () => [],
      userNonFundingLedgerUpdates: fakeLedger(source),
    };

    const { transfers } = await new PortfolioInfoRepository(client, () => NOW).getTransferHistory(
      USER,
      NO_BRIDGE,
    );

    expect(transfers.some((t) => t.time === oldTime)).toBe(true);
  });
});
