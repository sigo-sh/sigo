/**
 * Funds 读 runtime 的纯装配；WS 单连接、info client 与目标链（Arbitrum / HyperEVM）读配置由壳持有并注入（ADR-0135）。
 */

import type { Address, HyperliquidRealtime, Unsubscribe } from "@sigla/shared-kernel";

import type { CoreEvmTransferSystemTxRecord } from "../../domain/core-evm-transfer-flow/coreEvmTransferMatch";
import type { DepositFlowSourceNetwork } from "../../domain/deposit-flow/DepositFlow";
import type { FundsLedgerEntry } from "../../domain/ledger/FundsLedgerEntry";
import type { WithdrawalArrivalRecord } from "../../domain/withdrawal-flow/withdrawalMatch";
import {
  CoreEvmTransferArrivalReader,
  type CoreEvmTransferArrivalQuery,
} from "../../infrastructure/core-evm-transfer/CoreEvmTransferArrivalReader";
import {
  DepositSourceReceiptReader,
  type DepositSourceChainConfig,
  type DepositSourceReceiptStatus,
} from "../../infrastructure/deposit/DepositSourceReceiptReader";
import {
  FundsLedgerRepository,
  type FundsLedgerInfoClient,
} from "../../infrastructure/ledger/FundsLedgerRepository";
import {
  ArbitrumWithdrawalArrivalReader,
  type WithdrawalArrivalChainConfig,
  type WithdrawalArrivalQuery,
} from "../../infrastructure/withdrawal-arrival/ArbitrumWithdrawalArrivalReader";
import {
  HyperEvmWithdrawalArrivalReader,
  type HyperEvmWithdrawalArrivalChainConfig,
} from "../../infrastructure/withdrawal-arrival/HyperEvmWithdrawalArrivalReader";
import { createDefaultFundsIo, type FundsIo } from "./fundsIo";

/**
 * funds 通用账本读源：WS 推送 + HTTP 补查（生产实现 `FundsLedgerRepository`）。
 * 充值到账检测与提现核实共用同一条订阅（ADR-0155 决策 2、ADR-0156）。
 */
export interface FundsLedgerSource {
  subscribe(
    user: Address,
    onEntries: (entries: FundsLedgerEntry[]) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe;
  /** 完整读取 `startTime` 起的账本（翻完 HL 分页）；读不全时 reject，不返回截断结果。 */
  read(user: Address, startTime: number): Promise<FundsLedgerEntry[]>;
}

/**
 * 提现到账检测的目标链读源：按 `query.routeId` 读目标链上对 master 的 USDC 入账——Arbitrum 路线读
 * Arbitrum 入账（`ArbitrumWithdrawalArrivalReader`，ADR-0156 决策 3），HyperEVM 路线扫 system tx
 * （`HyperEvmWithdrawalArrivalReader`，ADR-0159 决策 4）。
 */
export interface WithdrawalArrivalSource {
  read(query: WithdrawalArrivalQuery): Promise<WithdrawalArrivalRecord[]>;
}

/**
 * 账户内划转 Spot→EVM 的到账读源：扫该资产 system address 打给 master 的 system tx，并带上 revert 复查结论
 * （`CoreEvmTransferArrivalReader`，ADR-0238 决策 2）。EVM→Spot 走账本（`ledger`），不经它。
 */
export interface CoreEvmTransferArrivalSource {
  read(query: CoreEvmTransferArrivalQuery): Promise<CoreEvmTransferSystemTxRecord[]>;
}

/**
 * 充值来源链 tx 的 receipt 读源（生产实现 `DepositSourceReceiptReader`；ADR-0158 决策 4）：
 * Deposit Flow 据此把回滚的来源 tx 转成失败终态。
 */
export interface DepositSourceReceiptSource {
  wait(
    sourceNetwork: DepositFlowSourceNetwork,
    txHash: `0x${string}`,
  ): Promise<DepositSourceReceiptStatus>;
}

export interface FundsRuntime {
  /** hook 侧读写 I/O（HL info / exchange 工厂、HyperEVM / Arbitrum 读）；见 `fundsIo.ts`。 */
  readonly io: FundsIo;
  readonly ledger: FundsLedgerSource;
  readonly withdrawalArrivals: WithdrawalArrivalSource;
  readonly coreEvmTransferArrivals: CoreEvmTransferArrivalSource;
  /** HyperEVM tx receipt 读源：充值来源 tx 与账户内划转 EVM→Spot 的用户 tx 共用。 */
  readonly depositSourceReceipts: DepositSourceReceiptSource;
}

export interface FundsRuntimeDeps extends HyperliquidRealtime {
  readonly infoClient: FundsLedgerInfoClient;
  /** 目标链（Arbitrum）读配置：RPC 与合约地址，壳传平台 runtime 的 NetworkConfig。 */
  readonly arbitrum: WithdrawalArrivalChainConfig;
  /** 目标链（HyperEVM）读配置：RPC、CoreDepositWallet 与原生 USDC 地址，壳传平台 runtime 的 NetworkConfig。 */
  readonly hyperEvm: HyperEvmWithdrawalArrivalChainConfig;
  /** 充值来源链（Arbitrum / HyperEVM）RPC 配置，壳传平台 runtime 的 NetworkConfig。 */
  readonly depositSourceChains: DepositSourceChainConfig;
  /** I/O 端口覆盖；缺省 = 生产构造（`createDefaultFundsIo`），壳 boot 不传即保持原行为。 */
  readonly io?: Partial<FundsIo>;
}

export function createFundsRuntime(deps: FundsRuntimeDeps): FundsRuntime {
  return {
    io: { ...createDefaultFundsIo(), ...deps.io },
    ledger: new FundsLedgerRepository(deps, deps.infoClient),
    withdrawalArrivals: createWithdrawalArrivalSource(
      new ArbitrumWithdrawalArrivalReader(deps.arbitrum),
      new HyperEvmWithdrawalArrivalReader(deps.hyperEvm),
    ),
    coreEvmTransferArrivals: new CoreEvmTransferArrivalReader(deps.hyperEvm),
    depositSourceReceipts: new DepositSourceReceiptReader(deps.depositSourceChains),
  };
}

/** 按路线分派到目标链读源（同一个注入接缝，ADR-0159 决策 4）。 */
function createWithdrawalArrivalSource(
  arbitrum: WithdrawalArrivalSource,
  hyperEvm: WithdrawalArrivalSource,
): WithdrawalArrivalSource {
  return {
    read: (query) => (query.routeId === "hyperevm" ? hyperEvm : arbitrum).read(query),
  };
}
