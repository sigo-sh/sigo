import type { WalletCustody } from "@sigla/account";
import {
  canSignOnChainTransactions,
  canSpendOutsideApp,
  signsSilently,
} from "@sigla/account/server";
import type { Address, Network } from "@sigla/shared-kernel";

import type { CoreEvmTransferAsset } from "./CoreEvmTransferAsset";
import type { FundingDirection } from "./funding-capability/FundingCapability";
import type { UsdcRouting } from "./usdcRouting";

export type FundingRouteId = "cctp" | "legacy-bridge" | "hyperevm";

export interface FundingRouteNetworkConfig {
  getCurrentNetwork(): Network;
  getChainId(): number;
  getRpcUrl(): string;
  getUsdcDecimals(): number;
  getMinDepositUsdc(): string;
  getCircleUsdcAddress(): Address;
  getCctpExtensionAddress(): Address;
  getCctpForwarderAddress(): Address;
  getCoreDepositWalletAddress(): Address;
  getHyperEvmRpcUrl(): string;
  getHyperEvmChainId(): number;
  getLegacyUsdcAddress(): Address;
  getLegacyBridgeAddress(): Address;
  isCctpFundingEnabled(): boolean;
}

interface FundingBalanceSource {
  readonly kind: "erc20";
  readonly rpcUrl: string;
  readonly tokenAddress: Address;
  readonly decimals: number;
}

/** HyperEVM route 的 deposit/withdraw 都复用既有 Core↔EVM transfer 执行器，不新写执行逻辑。 */
interface CoreEvmTransferRouteCapability {
  readonly kind: "core-evm-transfer";
}

interface CctpDepositCapability {
  readonly kind: "cctp";
  readonly extensionAddress: Address;
  readonly forwarderAddress: Address;
  readonly destinationDomain: 19;
  readonly destinationDex: 0;
  readonly minFinalityThreshold: 1000;
  readonly feeApiUrl: string;
}

interface LegacyDepositCapability {
  readonly kind: "legacy-transfer";
  readonly bridgeAddress: Address;
  readonly minimumUsdc: string;
}

interface CctpWithdrawCapability {
  readonly kind: "cctp";
  readonly destinationDomain: 3;
  readonly gasLimit: 200000;
  readonly data: "0x";
  readonly feeSource: {
    readonly rpcUrl: string;
    readonly coreDepositWalletAddress: Address;
    readonly decimals: number;
  };
}

interface LegacyWithdrawCapability {
  readonly kind: "legacy-withdraw3";
  readonly feeUsdc: "1";
}

interface FundingRouteBase {
  readonly id: FundingRouteId;
  /**
   * 用户可见网络标签按**角色**定，不按 route id 定（ADR-0145 决策 4）：当前方向的默认 Arbitrum
   * route 恒为 `arbitrum`（不论是 CCTP 还是 Legacy）；只有 Legacy 作为非默认的兼容项出现时才是
   * `arbitrum-legacy`。
   */
  readonly labelKey: "arbitrum" | "arbitrum-legacy" | "hyperevm";
  readonly asset: "USDC";
  readonly network: Network;
  readonly chainId: number;
  readonly balance: FundingBalanceSource;
  readonly creditDetection: "hypercore-equity";
  /** 该 route 独有、用户须知的事实；没有则 `null`。 */
  readonly warning: "cctp-fee-deducted" | "legacy-usdc2" | "hyperevm-same-address" | null;
}

export interface CctpFundingRoute extends FundingRouteBase {
  readonly id: "cctp";
  readonly destinationAsset: "Circle USDC";
  readonly deposit: CctpDepositCapability;
  readonly withdraw: CctpWithdrawCapability;
}

export interface LegacyFundingRoute extends FundingRouteBase {
  readonly id: "legacy-bridge";
  readonly destinationAsset: "Circle USDC" | "USDC2";
  readonly deposit: LegacyDepositCapability;
  readonly withdraw: LegacyWithdrawCapability;
}

/**
 * HyperEVM route——USDC Funding Routes 的第三条腿（ADR-0145 决策 4）。执行是既有
 * Core↔EVM transfer 能力的 USDC 实例：deposit = EVM→Core（`executeEvmToCore`），
 * withdraw = Core→EVM（`executeCoreToEvm`）。`coreEvmAsset` 带上执行所需的完整
 * `CoreEvmTransferAsset`（由调用方从实时 Spot 元数据构造，本 domain 不持有）。
 */
export interface HyperEvmFundingRoute extends FundingRouteBase {
  readonly id: "hyperevm";
  readonly destinationAsset: "USDC";
  readonly deposit: CoreEvmTransferRouteCapability;
  readonly withdraw: CoreEvmTransferRouteCapability;
  readonly coreEvmAsset: CoreEvmTransferAsset;
}

export type FundingRoute = CctpFundingRoute | LegacyFundingRoute | HyperEvmFundingRoute;

function requireContractAddress(label: string, address: Address): Address {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address) || /^0x0{40}$/i.test(address)) {
    throw new Error(`Invalid funding route ${label}`);
  }
  return address;
}

function makeCctpRoute(network: FundingRouteNetworkConfig): CctpFundingRoute {
  const environment = network.getCurrentNetwork() === "mainnet" ? "" : "-sandbox";
  return {
    id: "cctp",
    labelKey: "arbitrum",
    asset: "USDC",
    network: network.getCurrentNetwork(),
    chainId: network.getChainId(),
    balance: {
      kind: "erc20",
      rpcUrl: network.getRpcUrl(),
      tokenAddress: requireContractAddress("Circle USDC address", network.getCircleUsdcAddress()),
      decimals: network.getUsdcDecimals(),
    },
    deposit: {
      kind: "cctp",
      extensionAddress: requireContractAddress(
        "CCTP extension address",
        network.getCctpExtensionAddress(),
      ),
      forwarderAddress: requireContractAddress(
        "CCTP forwarder address",
        network.getCctpForwarderAddress(),
      ),
      destinationDomain: 19,
      destinationDex: 0,
      minFinalityThreshold: 1000,
      feeApiUrl: `https://iris-api${environment}.circle.com/v2/burn/USDC/fees/3/19?forward=true&hyperCoreDeposit=true`,
    },
    withdraw: {
      kind: "cctp",
      destinationDomain: 3,
      gasLimit: 200000,
      data: "0x",
      feeSource: {
        rpcUrl: network.getHyperEvmRpcUrl(),
        coreDepositWalletAddress: requireContractAddress(
          "CoreDepositWallet address",
          network.getCoreDepositWalletAddress(),
        ),
        decimals: network.getUsdcDecimals(),
      },
    },
    destinationAsset: "Circle USDC",
    creditDetection: "hypercore-equity",
    warning: "cctp-fee-deducted",
  };
}

/** `role`：`default` = 本方向默认 route（标签即链名）；`compat` = CCTP 为默认时的显式兼容项。 */
function makeLegacyRoute(
  network: FundingRouteNetworkConfig,
  role: "default" | "compat",
): LegacyFundingRoute {
  const isTestnet = network.getCurrentNetwork() === "testnet";
  return {
    id: "legacy-bridge",
    labelKey: role === "default" ? "arbitrum" : "arbitrum-legacy",
    asset: "USDC",
    network: network.getCurrentNetwork(),
    chainId: network.getChainId(),
    balance: {
      kind: "erc20",
      rpcUrl: network.getRpcUrl(),
      tokenAddress: requireContractAddress("legacy USDC address", network.getLegacyUsdcAddress()),
      decimals: network.getUsdcDecimals(),
    },
    deposit: {
      kind: "legacy-transfer",
      bridgeAddress: requireContractAddress(
        "legacy bridge address",
        network.getLegacyBridgeAddress(),
      ),
      minimumUsdc: network.getMinDepositUsdc(),
    },
    withdraw: { kind: "legacy-withdraw3", feeUsdc: "1" },
    destinationAsset: isTestnet ? "USDC2" : "Circle USDC",
    creditDetection: "hypercore-equity",
    // mainnet bridge2 收的就是 Circle 原生 USDC，与 CCTP 同币，无须额外提示；testnet 是 USDC2。
    // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/usdc
    warning: isTestnet ? "legacy-usdc2" : null,
  };
}

/**
 * HyperEVM route——`coreEvmAsset` 由调用方从实时 Spot USDC 元数据构造（`createCoreEvmTransferAsset`）
 * 后传入；本 domain 不读 Spot、不持有资产清单，asset 缺失时 {@link getFundingRoutes} 直接不追加本 route
 * （fail safe，同 Funding Capability 的「读不到就不发布」判据）。
 */
function makeHyperEvmRoute(
  network: FundingRouteNetworkConfig,
  coreEvmAsset: CoreEvmTransferAsset,
): HyperEvmFundingRoute {
  if (coreEvmAsset.evmContractAddress === null) {
    throw new Error(
      "HyperEVM funding route requires an ERC-20 USDC contract, not the native asset",
    );
  }
  return {
    id: "hyperevm",
    labelKey: "hyperevm",
    asset: "USDC",
    network: network.getCurrentNetwork(),
    chainId: network.getHyperEvmChainId(),
    balance: {
      kind: "erc20",
      rpcUrl: network.getHyperEvmRpcUrl(),
      tokenAddress: coreEvmAsset.evmContractAddress,
      decimals: coreEvmAsset.evmWeiDecimals,
    },
    deposit: { kind: "core-evm-transfer" },
    withdraw: { kind: "core-evm-transfer" },
    destinationAsset: "USDC",
    creditDetection: "hypercore-equity",
    warning: "hyperevm-same-address",
    coreEvmAsset,
  };
}

/**
 * 按方向可选的 USDC route 集合——第一项恒是该方向的默认 route（`usdcRouting` 裁定，
 * mainnet 安全门已在 `resolveUsdcRouting` 应用，这里不重复判）。ADR-0145 决策 4：
 * Legacy 只在**不是**默认时才作为显式选项出现；Withdraw 不给用户手选默认 Arbitrum route
 * 之外的 CCTP/Legacy 二选一，但 HyperEVM 两个方向都作为显式第二项出现。
 *
 * `hyperEvmUsdcAsset` 缺省（未传 / null）时不追加 HyperEVM route——调用方（壳）按
 * {@link offersHyperEvmRoute} 与资产就绪态决定要不要传。
 */
/**
 * 这个 master 的托管形态能不能走 HyperEVM USDC route——两方向各一条判据，壳只问这一处
 * （决定要不要读 `hyperEvmUsdcAsset` 并传给 capability），执行 hook 再按同一谓词兜底。
 *
 * - deposit：静默签名钱包走 Arbitrum 自动桥（ADR-0043 B1），gas 判据钉死 Arbitrum ETH、未随
 *   HyperEVM route 泛化（SIGLA-875）⇒ 只给「非静默 **且** 本设备能签链上交易」的钱包。配对手机
 *   非静默但不能签链上交易（ADR-0207）⇒ 不发布，否则会渲染必失败的 HyperEvmDepositForm（SIGLA-1800）。
 * - withdraw：资金落在 master 自己的 HyperEVM 地址。app 托管钱包在 HyperEVM 无 HYPE gas、本 App
 *   也不提供 EVM→Core 转回，唯一出口是导出私钥 ⇒ 资金事实搁浅，只给能在 App 外自行动用的钱包
 *   （ADR-0160 同一判据 `canSpendOutsideApp`）。
 *
 * 钱包未就绪（null）一律不给——fail closed。
 */
export function offersHyperEvmRoute(
  direction: FundingDirection,
  wallet: { readonly custody: WalletCustody } | null,
): boolean {
  if (wallet === null) return false;
  return direction === "deposit"
    ? !signsSilently(wallet) && canSignOnChainTransactions(wallet)
    : canSpendOutsideApp(wallet);
}

export function getFundingRoutes(
  network: FundingRouteNetworkConfig,
  direction: FundingDirection,
  usdcRouting: UsdcRouting,
  hyperEvmUsdcAsset?: CoreEvmTransferAsset | null,
): readonly FundingRoute[] {
  const defaultId =
    direction === "deposit" ? usdcRouting.depositRouteId : usdcRouting.withdrawalRouteId;
  const defaultRoute =
    defaultId === "cctp" ? makeCctpRoute(network) : makeLegacyRoute(network, "default");
  const hyperEvmRoute =
    hyperEvmUsdcAsset != null ? [makeHyperEvmRoute(network, hyperEvmUsdcAsset)] : [];
  if (direction === "withdraw") return [defaultRoute, ...hyperEvmRoute];
  const arbitrumRoutes =
    defaultId === "cctp" ? [defaultRoute, makeLegacyRoute(network, "compat")] : [defaultRoute];
  return [...arbitrumRoutes, ...hyperEvmRoute];
}

export function getDefaultFundingRoute(routes: readonly FundingRoute[]): FundingRoute {
  const route = routes[0];
  if (!route) throw new Error("Funding routes are not configured");
  return route;
}
