import {
  readTimeRange,
  safeBN,
  withThousands,
  type Address,
  type TimeRangePage,
} from "@sigla/shared-kernel/server";

import {
  classifyTransferDelta,
  EMPTY_ACROSS_BRIDGE_CONTEXT,
  type AcrossBridgeContext,
  type PortfolioLedgerDelta,
  type UsdcBridgeContext,
} from "../domain/calculators/PortfolioTransferClassifier";
import type { PortfolioLedgerActivity, PortfolioTransferEvent } from "../domain/PortfolioActivity";
import type {
  PortfolioHistoryPoint,
  PortfolioHistoryRange,
  PortfolioHistorySnapshot,
} from "../domain/PortfolioHistory";

export interface RawPortfolioMetrics {
  readonly accountValueHistory: ReadonlyArray<readonly [timestamp: number, value: string]>;
  readonly pnlHistory: ReadonlyArray<readonly [timestamp: number, value: string]>;
  readonly vlm: string;
}

export type RawPortfolioHistoryEntry = readonly [
  range: PortfolioHistoryRange,
  data: RawPortfolioMetrics,
];
export type RawPortfolioHistoryResponse = ReadonlyArray<RawPortfolioHistoryEntry>;

export interface PortfolioInfoClient {
  portfolio(params: { readonly user: Address }): Promise<RawPortfolioHistoryResponse>;
  userNonFundingLedgerUpdates(params: {
    readonly user: Address;
    readonly startTime?: number;
    readonly endTime?: number | null;
  }): Promise<RawNonFundingLedgerResponse>;
}

interface RawNonFundingLedgerDelta {
  readonly type: string;
}

export interface RawNonFundingLedgerUpdate {
  readonly time: number;
  readonly hash: string;
  readonly delta: RawNonFundingLedgerDelta;
}

export type RawNonFundingLedgerResponse = ReadonlyArray<RawNonFundingLedgerUpdate>;
export type PortfolioTransferHistory = Pick<PortfolioLedgerActivity, "transfers">;

/**
 * `userNonFundingLedgerUpdates` 单页上限（HL 时间区间类 info 分页，账本 2000 条）。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination
 */
const LEDGER_PAGE_SIZE = 2000;

function mapHistoryPoint([timestamp, value]: readonly [number, string]): PortfolioHistoryPoint {
  return { timestamp, value: safeBN(value).toFixed() };
}

function mapHistorySnapshot([range, data]: RawPortfolioHistoryEntry): PortfolioHistorySnapshot {
  return {
    range,
    accountValueHistory: data.accountValueHistory.map(mapHistoryPoint),
    pnlHistory: data.pnlHistory.map(mapHistoryPoint),
    volumeUsdc: safeBN(data.vlm).toFixed(),
  };
}

/** USDC 计价的 ledger delta 的费用资产。 */
const USDC = "USDC";

function isAddress(value: unknown): value is Address {
  return typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function str(fields: Record<string, unknown>, key: string): string | undefined {
  return typeof fields[key] === "string" ? fields[key] : undefined;
}

/**
 * wire → 归一化 delta 的类型守卫（SIGLA-1286，覆盖官方 `Ese` 认识的全部非 funding 类型）。
 * 查不全必需字段 = 该行丢弃（同官方：未知类型/残缺字段一律不出行），不抛错。
 */
function decodeDelta(raw: RawNonFundingLedgerDelta): PortfolioLedgerDelta | null {
  if (!isRecord(raw)) return null;
  const f = raw as Record<string, unknown>;
  switch (raw.type) {
    case "liquidation": {
      const accountValue = str(f, "accountValue");
      return accountValue === undefined ? null : { kind: "liquidation", accountValue };
    }
    case "deposit": {
      const usdc = str(f, "usdc");
      return usdc === undefined ? null : { kind: "deposit", usdc };
    }
    case "welcomeBonus": {
      const usdc = str(f, "usdc");
      return usdc === undefined ? null : { kind: "welcomeBonus", usdc };
    }
    case "withdraw": {
      const usdc = str(f, "usdc");
      const fee = str(f, "fee");
      return usdc === undefined || fee === undefined ? null : { kind: "withdraw", usdc, fee };
    }
    case "vaultCreate": {
      const usdc = str(f, "usdc");
      const fee = str(f, "fee");
      return usdc === undefined || fee === undefined ? null : { kind: "vaultCreate", usdc, fee };
    }
    case "vaultDeposit": {
      const usdc = str(f, "usdc");
      return usdc === undefined ? null : { kind: "vaultDeposit", usdc };
    }
    case "vaultDistribution": {
      const usdc = str(f, "usdc");
      return usdc === undefined ? null : { kind: "vaultDistribution", usdc };
    }
    case "vaultWithdraw": {
      const netWithdrawnUsd = str(f, "netWithdrawnUsd");
      const commission = str(f, "commission");
      return netWithdrawnUsd === undefined || commission === undefined
        ? null
        : { kind: "vaultWithdraw", netWithdrawnUsd, commission };
    }
    case "vaultLeaderCommission": {
      const usdc = str(f, "usdc");
      return usdc === undefined ? null : { kind: "vaultLeaderCommission", usdc };
    }
    case "hip3LiquidatorDeposit":
    case "hip3LiquidatorWithdraw": {
      const amount = str(f, "amount");
      const token = str(f, "token");
      if (amount === undefined || token === undefined) return null;
      return raw.type === "hip3LiquidatorDeposit"
        ? { kind: "hip3LiquidatorDeposit", amount, token }
        : { kind: "hip3LiquidatorWithdraw", amount, token };
    }
    case "send": {
      const user = f["user"];
      const destination = f["destination"];
      const token = str(f, "token");
      const amount = str(f, "amount");
      const fee = str(f, "fee");
      const feeToken = str(f, "feeToken");
      const destinationDex = str(f, "destinationDex");
      if (
        !isAddress(user) ||
        !isAddress(destination) ||
        token === undefined ||
        amount === undefined ||
        fee === undefined ||
        feeToken === undefined ||
        destinationDex === undefined
      ) {
        return null;
      }
      const nativeTokenFee = str(f, "nativeTokenFee");
      const nonce = f["nonce"];
      return {
        kind: "send",
        user,
        destination,
        destinationDex,
        token,
        amount,
        fee,
        feeToken,
        nativeTokenFee: nativeTokenFee ?? null,
        nonce: typeof nonce === "number" ? nonce : null,
      };
    }
    case "spotTransfer": {
      const user = f["user"];
      const destination = f["destination"];
      const token = str(f, "token");
      const amount = str(f, "amount");
      const fee = str(f, "fee");
      const feeToken = str(f, "feeToken");
      if (
        !isAddress(user) ||
        !isAddress(destination) ||
        token === undefined ||
        amount === undefined ||
        fee === undefined ||
        feeToken === undefined
      ) {
        return null;
      }
      return { kind: "spotTransfer", user, destination, token, amount, fee, feeToken };
    }
    case "internalTransfer": {
      const user = f["user"];
      const destination = f["destination"];
      const usdc = str(f, "usdc");
      const fee = str(f, "fee");
      if (!isAddress(user) || !isAddress(destination) || usdc === undefined || fee === undefined) {
        return null;
      }
      return { kind: "internalTransfer", user, destination, usdc, fee };
    }
    case "subAccountTransfer": {
      const user = f["user"];
      const destination = f["destination"];
      const usdc = str(f, "usdc");
      if (!isAddress(user) || !isAddress(destination) || usdc === undefined) return null;
      return { kind: "subAccountTransfer", user, destination, usdc };
    }
    case "accountClassTransfer": {
      const usdc = str(f, "usdc");
      if (usdc === undefined || typeof f["toPerp"] !== "boolean") return null;
      return { kind: "accountClassTransfer", usdc, toPerp: f["toPerp"] };
    }
    case "cStakingTransfer": {
      const amount = str(f, "amount");
      const token = str(f, "token");
      if (amount === undefined || token === undefined || typeof f["isDeposit"] !== "boolean") {
        return null;
      }
      return { kind: "cStakingTransfer", amount, token, isDeposit: f["isDeposit"] };
    }
    case "borrowLend": {
      const amount = str(f, "amount");
      const token = str(f, "token");
      const operation = f["operation"];
      if (
        amount === undefined ||
        token === undefined ||
        (operation !== "supply" &&
          operation !== "withdraw" &&
          operation !== "borrow" &&
          operation !== "repay")
      ) {
        return null;
      }
      return { kind: "borrowLend", operation, amount, token };
    }
    case "spotGenesis":
    case "deployGasAuction":
    case "gossipPriorityGasAuction":
    case "accountActivationGas": {
      const amount = str(f, "amount");
      const token = str(f, "token");
      if (amount === undefined || token === undefined) return null;
      return { kind: raw.type, amount, token };
    }
    case "rewardsClaim": {
      const amount = str(f, "amount");
      if (amount === undefined) return null;
      return { kind: "rewardsClaim", amount, token: str(f, "token") ?? null };
    }
    case "activateDexAbstraction": {
      const amount = str(f, "amount");
      const dex = str(f, "dex");
      const token = str(f, "token");
      if (amount === undefined || dex === undefined || token === undefined) return null;
      return { kind: "activateDexAbstraction", amount, dex, token };
    }
    default:
      return null;
  }
}

function actionId(row: RawNonFundingLedgerUpdate, suffix: string): string {
  return `${String(row.time)}-${row.hash}-${suffix}`;
}

/** USDC 费用恒按裸数值印；非 USDC 费用随数字格式偏好印千分位 + 原始 L1 token 名（显示名在壳层换，ADR-0167）。 */
function formatFee(feeAmount: ReturnType<typeof safeBN> | null, feeAsset: string): string {
  if (feeAmount === null) return "0";
  return feeAsset === USDC
    ? feeAmount.toFixed()
    : `${withThousands(feeAmount.toFixed())} ${feeAsset}`;
}

function mapTransfer(
  row: RawNonFundingLedgerUpdate,
  user: Address,
  bridge: UsdcBridgeContext,
  acrossBridge: AcrossBridgeContext,
): PortfolioTransferEvent | null {
  const delta = decodeDelta(row.delta);
  if (delta === null) return null;
  const classified = classifyTransferDelta(delta, user, bridge, acrossBridge);
  if (classified === null) return null;
  return {
    id: actionId(row, delta.kind),
    time: row.time,
    status: classified.status,
    action: classified.actionToken,
    actionKind: classified.actionKind,
    source: classified.source,
    destination: classified.destination,
    amount: classified.amount,
    asset: classified.asset,
    counterpartyAddress: classified.counterpartyAddress,
    fee: formatFee(classified.feeAmount, classified.feeAsset),
    hash: row.hash,
    feeAmount: classified.feeAmount?.toFixed() ?? null,
    feeAsset: classified.feeAsset,
    bridgeExplorerTxUrl: classified.bridgeExplorerTxUrl,
  };
}

/**
 * `vaultWithdraw` 带正手续费（leader commission）时官方拆成两行（`Ej`）：原行 + 合成的
 * `vaultLeaderCommission` 行（time -10，同 hash）。只在 infra 层拆——分类器只认干净的归一化
 * delta，不处理「一条 wire 行变两条展示行」这种行级结构。
 */
function splitVaultCommissionRows(
  rows: RawNonFundingLedgerResponse,
): ReadonlyArray<RawNonFundingLedgerUpdate> {
  return rows.flatMap((row) => {
    const delta = row.delta as RawNonFundingLedgerDelta & Record<string, unknown>;
    if (delta.type !== "vaultWithdraw") return [row];
    const commission = str(delta, "commission");
    if (commission === undefined || safeBN(commission).lte(0)) return [row];
    return [
      row,
      {
        time: row.time - 10,
        hash: row.hash,
        delta: { type: "vaultLeaderCommission", usdc: commission },
      },
    ];
  });
}

function sortNewestFirst<T extends { readonly time: number }>(items: ReadonlyArray<T>): T[] {
  return [...items].sort((a, b) => b.time - a.time);
}

/** 续页边界同一时刻的重叠行按 time+hash 去重（同 `dedupeFundings` 口径）。 */
function dedupeLedgerRows(
  rows: ReadonlyArray<RawNonFundingLedgerUpdate>,
): ReadonlyArray<RawNonFundingLedgerUpdate> {
  const byKey = new Map<string, RawNonFundingLedgerUpdate>();
  for (const row of rows) byKey.set(`${String(row.time)}-${row.hash}`, row);
  return [...byKey.values()];
}

export class PortfolioInfoRepository {
  private readonly client: PortfolioInfoClient;
  private readonly now: () => number;

  constructor(client: PortfolioInfoClient, now: () => number = Date.now) {
    this.client = client;
    this.now = now;
  }

  /**
   * HL `/info type:portfolio` 预聚合历史图表数据。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-portfolio
   */
  async getPortfolioHistory(user: Address): Promise<ReadonlyArray<PortfolioHistorySnapshot>> {
    const raw = await this.client.portfolio({ user });
    return raw.map(mapHistorySnapshot);
  }

  /**
   * HL `/info type:userNonFundingLedgerUpdates` 非 funding 账本全量（SIGLA-1287，推翻此前
   * 90 天窗口的裁决）。Portfolio 只从这里读取资金进出/转账；borrowLend operation 现已并入转账
   * （SIGLA-1286）。`bridge` 由调用方（headless）从 `@sigla/spot` 的 spotMeta 投影取 USDC 的
   * evmContract 地址，供 `send` 的 Deposit 判别用——repository 本身不碰 spot 领域。`acrossBridge`
   * 同理由调用方读 Across `/hyperliquid-transfers`（SIGLA-1305），缺省（读失败 / 未到位）即
   * {@link EMPTY_ACROSS_BRIDGE_CONTEXT}，桥腿行退回既有泛化语义，不影响其余行。
   *
   * 从账户首条正向按 2000 条/段读到现在（同 `PerpsInfoRepository.getUserFundingAll` 口径）：
   * 续页以上段末条时间本身作下一 `startTime`，重叠行按 time+hash 去重；段不满页即读完。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
   * · https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination
   */
  async getTransferHistory(
    user: Address,
    bridge: UsdcBridgeContext,
    acrossBridge: AcrossBridgeContext = EMPTY_ACROSS_BRIDGE_CONTEXT,
  ): Promise<PortfolioTransferHistory> {
    const raw = await readTimeRange(
      (startTime, endTime) => this.readLedgerPage(user, startTime, endTime),
      0,
      this.now(),
    );

    const expanded = splitVaultCommissionRows(dedupeLedgerRows(raw));
    const transfers = expanded.flatMap((row) => {
      const event = mapTransfer(row, user, bridge, acrossBridge);
      return event === null ? [] : [event];
    });

    return { transfers: sortNewestFirst(transfers) };
  }

  private async readLedgerPage(
    user: Address,
    startTime: number,
    endTime: number,
  ): Promise<TimeRangePage<RawNonFundingLedgerUpdate>> {
    const rows = await this.client.userNonFundingLedgerUpdates({ user, startTime, endTime });
    return {
      rows,
      isFull: rows.length >= LEDGER_PAGE_SIZE,
      lastTime: rows.at(-1)?.time ?? null,
    };
  }
}
