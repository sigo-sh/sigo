/**
 * Funds 读写 I/O 的注入端口（ADR-0135 同一接缝思路，对齐 spot 的 `createSpotRuntime` 注入 InfoClient）：
 * funds hook 不再自己 new client，而是经 `useFundsIo()` 取工厂 / 读函数。
 *
 * - 生产构造 = `createDefaultFundsIo`，由 `createFundsRuntime` 装进 runtime；壳 boot 不传 `io` 即用它；
 * - 绕过 HL SDK 的 HTTP / 链上只读（Circle CCTP 费率、HyperUnit `/estimate-fees` `/gen` `/operations`、
 *   `/info` usdcRouting、LI.FI 报价、CoreDepositWallet 提现费）同样收口在这里，解码 / 防篡改闸仍在各 reader 内；
 * - 写路径只换「client 从哪来」：exchange 仍由 `createFundsExchange` 装（签名器 / nonce 原样透传），
 *   钱包侧写（EVM→Core、充值）照旧走调用方的 SessionWallet provider，不经本端口；
 * - 测试经 `@sigla/funds/testing` 的 `createTestFundsRuntime({ io })` 换掉它（读口缺省回空、写口未摆即拒）。
 */
import type BigNumber from "bignumber.js";

import { useRuntime } from "@sigla/runtime-registry";
import {
  createInfoClient,
  createRawInfoRequester,
  type Address,
  type NetworkConfig,
} from "@sigla/shared-kernel";

import type { FundingVendorQuotes } from "../../domain/funding-capability/resolveFundingCapabilities";
import type { CctpFundingRoute, FundingRoute } from "../../domain/FundingRoute";
import type { UnitGeneratedAddress } from "../../domain/unit/UnitGeneratedAddress";
import type { UnitOperationRecord } from "../../domain/unit/UnitOperation";
import type { UsdcRoutingWire } from "../../domain/usdcRouting";
import type { UsdtSwapQuote } from "../../domain/usdt-swap/UsdtSwapQuote";
import type { HyperEvmWithdrawalGateReading } from "../../domain/withdraw/hyperEvmWithdrawalGate";
import {
  simulateLinkedTransferOn,
  type LinkedTransferSimulation,
} from "../../infrastructure/core-evm-transfer/linkedTransferSimulation";
import {
  readHyperUnitProtocolReferences,
  type HyperUnitProtocolReferences,
} from "../../infrastructure/core-token-send/HyperUnitProtocolReader";
import { readCctpDepositFee } from "../../infrastructure/deposit/CctpFeeReader";
import {
  readWalletNativeBalance,
  type NativeBalanceNetworkConfig,
} from "../../infrastructure/deposit/NativeBalanceReader";
import { readWalletUsdcBalance } from "../../infrastructure/deposit/UsdcBalanceReader";
import {
  createFundsExchange,
  type FundsActionWallet,
  type FundsExchange,
} from "../../infrastructure/FundsExchangeClient";
import {
  createHyperEvmReader,
  type HyperEvmNetworkConfig,
  type HyperEvmReaderClient,
} from "../../infrastructure/HyperEvmReader";
import {
  readUnitGeneratedAddress,
  readUnitOperations,
  readUnitVendorQuotes,
  type UnitAddressRequest,
} from "../../infrastructure/unit/HyperUnitCapabilityReader";
import { readUsdcRouting } from "../../infrastructure/UsdcRoutingReader";
import {
  readUsdtSwapQuote,
  type ReadUsdtSwapQuoteParams,
} from "../../infrastructure/usdt-swap/LifiQuoteReader";
import {
  createUsdtSwapChain,
  type CreateUsdtSwapChainParams,
  type UsdtSwapChain,
} from "../../infrastructure/usdt-swap/UsdtSwapChain";
import { readCctpWithdrawFee } from "../../infrastructure/withdraw/CctpWithdrawFeeReader";
import {
  readHyperEvmWithdrawalGateFor,
  type HyperEvmWithdrawalGateChainConfig,
} from "../../infrastructure/withdraw/HyperEvmWithdrawalGateReader";
import { fundsRuntimeSlot } from "./fundsRuntimeSlot";

type CoreEvmTransferFlowAssetArg = Parameters<typeof simulateLinkedTransferOn>[1];

/** HL info client（shared-kernel 的 `createInfoClient` 产物）。 */
export type FundsInfoClient = ReturnType<typeof createInfoClient>;

export interface FundsIo {
  /** HL info client（Pre-Transfer Check、账本 / 子账户读、HyperUnit 协议地址）。 */
  readonly createInfoClient: (network: NetworkConfig) => FundsInfoClient;
  /** HL exchange 写口工厂：签名器与 nonce 来源原样透传给 `createFundsExchange`。 */
  readonly createExchange: (
    network: NetworkConfig,
    wallet: FundsActionWallet,
    nonceManager?: () => number,
  ) => FundsExchange;
  /** HyperEVM 只读 client（余额 / 批量余额 / gas 报价 / 回执）。 */
  readonly createHyperEvmReader: (network: HyperEvmNetworkConfig) => HyperEvmReaderClient;
  /** HyperEVM 提现（USDC Spot→EVM）提交前闸的链上读。 */
  readonly readHyperEvmWithdrawalGate: (
    chain: HyperEvmWithdrawalGateChainConfig,
    recipient: Address,
  ) => Promise<HyperEvmWithdrawalGateReading>;
  /** 普通 ERC-20 Spot→EVM 提交前闸：模拟到账 system tx 的 `transfer`。 */
  readonly simulateLinkedTransfer: (
    rpcUrl: string,
    asset: CoreEvmTransferFlowAssetArg,
    recipient: Address,
    units: bigint,
  ) => Promise<LinkedTransferSimulation>;
  /** Arbitrum 钱包 USDC 余额（充值 MAX / 到账桥入）。 */
  readonly readWalletUsdcBalance: (route: FundingRoute, owner: Address) => Promise<BigNumber>;
  /** Arbitrum 钱包原生 ETH 余额（到账桥入的 gas 判据）。 */
  readonly readWalletNativeBalance: (
    network: NativeBalanceNetworkConfig,
    owner: Address,
  ) => Promise<BigNumber>;
  /** HL `/info` `{"type":"usdcRouting"}`（未文档化，裸 requester）：按方向的默认 USDC route。 */
  readonly readUsdcRouting: (
    network: NetworkConfig,
    signal?: AbortSignal,
  ) => Promise<UsdcRoutingWire>;
  /** Circle CCTP fast-transfer 充值费（human USDC，不带金额 ⇒ 只含 forwarding fee）。 */
  readonly readCctpDepositFee: (feeApiUrl: string) => Promise<BigNumber>;
  /** CoreDepositWallet `calculateCrossChainWithdrawalFee`：CCTP 提现 forwarding fee（human USDC）。 */
  readonly readCctpWithdrawFee: (route: CctpFundingRoute) => Promise<BigNumber>;
  /** HyperUnit `/v2/estimate-fees`：vendor 报价表。 */
  readonly readUnitVendorQuotes: (apiUrl: string) => Promise<FundingVendorQuotes>;
  /** HyperUnit `/gen`：充值 / 提现 protocol address。 */
  readonly readUnitGeneratedAddress: (
    apiUrl: string,
    request: UnitAddressRequest,
  ) => Promise<UnitGeneratedAddress>;
  /** HyperUnit `/operations/:user`：充提记录。 */
  readonly readUnitOperations: (
    apiUrl: string,
    user: Address,
  ) => Promise<readonly UnitOperationRecord[]>;
  /** HyperUnit `/operations/:user` 的 protocol address / nonce 引用（Send 最近收款人排除用）。 */
  readonly readHyperUnitProtocolReferences: (
    apiUrl: string,
    user: Address,
  ) => Promise<HyperUnitProtocolReferences>;
  /** LI.FI `GET /v1/quote`（USDT→USDC 同链兑换报价；防篡改闸在 reader 内）。 */
  readonly readUsdtSwapQuote: (params: ReadUsdtSwapQuoteParams) => Promise<UsdtSwapQuote>;
  /** USDT 兑换的 Arbitrum 读写端口：读走公共 RPC，写（approve / swap）经调用方钱包 provider。 */
  readonly createUsdtSwapChain: (params: CreateUsdtSwapChainParams) => UsdtSwapChain;
}

/** 生产构造：与收口前各 hook 里的直接调用逐一对应。 */
export function createDefaultFundsIo(): FundsIo {
  return {
    createInfoClient,
    createExchange: createFundsExchange,
    createHyperEvmReader,
    readHyperEvmWithdrawalGate: readHyperEvmWithdrawalGateFor,
    simulateLinkedTransfer: simulateLinkedTransferOn,
    readWalletUsdcBalance,
    readWalletNativeBalance,
    readUsdcRouting: (network, signal) => readUsdcRouting(createRawInfoRequester(network), signal),
    readCctpDepositFee: (feeApiUrl) => readCctpDepositFee(feeApiUrl),
    readCctpWithdrawFee: (route) => readCctpWithdrawFee(route),
    readUnitVendorQuotes: (apiUrl) => readUnitVendorQuotes(apiUrl),
    readUnitGeneratedAddress: (apiUrl, request) => readUnitGeneratedAddress(apiUrl, request),
    readUnitOperations: (apiUrl, user) => readUnitOperations(apiUrl, user),
    readHyperUnitProtocolReferences: (apiUrl, user) =>
      readHyperUnitProtocolReferences(apiUrl, user),
    readUsdtSwapQuote,
    createUsdtSwapChain,
  };
}

/**
 * funds hook 取 I/O 的唯一入口：必绑——funds runtime 未注入即抛（点名 slot），不静默回落生产 I/O
 * （漏注入的单测 / story 会打真网络）。测试走 `@sigla/funds/testing` 的 `createTestFundsRuntime` /
 * `TestFundsProvider`（SIG-114）。
 */
export function useFundsIo(): FundsIo {
  return useRuntime(fundsRuntimeSlot).io;
}
