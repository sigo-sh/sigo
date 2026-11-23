/**
 * Funds Account Sources —— 出入金会话（`useWithdrawSession` / `useDepositSession`）的读源端口。
 *
 * funds 不依赖 perps / spot / portfolio（横向 context 不互引）：会话要的账户摘要、写后回读与
 * HyperEVM route 的 Spot 读，端口**类型**定义在这里，壳写一个薄 hook（`useFundsAccountSources`）
 * 只把三家读 hook 的结果原样塞进来——零规则。映射（USDC 定位、可动用额、gas 兜底）与「要不要读」
 * 的 demand 门都归本文件，壳不再各写一份 `useHyperEvmRouteBalances` / `useHyperEvmUsdcAsset`。
 *
 * 端口是**数据**不是 hook：把读 hook 当参数注入 funds 会让 React Compiler 判「动态 hook」整函数 bail。
 * 代价：HyperEVM route 的余额读按「本方向给不给 HyperEVM route」开门，而不是按「当前选中了它」——
 * 选中态住在会话内部，壳在会话之前就得把读源交进来。
 */
import BigNumber from "bignumber.js";

import { IDLE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";

import {
  hyperEvmUsdcAsset,
  hyperEvmUsdcAssetDemand,
  type HyperCoreSpotNetworkConfig,
} from "../../../application/hypercore-spot/hyperCoreSpotAssets";
import type { CoreEvmTransferAsset } from "../../../domain/CoreEvmTransferAsset";
import type { FundingDirection } from "../../../domain/funding-capability/FundingCapability";
import { offersHyperEvmRoute } from "../../../domain/FundingRoute";
import {
  hyperCoreUsdcAvailable,
  type HyperCoreSpotBalanceRow,
  type HyperCoreSpotToken,
} from "../../../domain/hypercore-spot/hyperCoreSpotToken";
import type { WithdrawableAccount } from "../withdrawal-flow/useUsdcWithdraw";

/** 提现所需的账户摘要读（perps `useAccountSummary` 的结构子集）。 */
export interface FundsAccountSummaryRead {
  readonly data: WithdrawableAccount | undefined;
  readonly isError: boolean;
  readonly refetch: () => unknown;
}

/** HyperEVM route 的 Spot 读（`@sigla/spot` 读 hook 的结构子集，壳原样喂进来）。 */
export interface FundsHyperEvmSources {
  /** spotMeta token 列表（`useSpotMarkets().tokens`）。 */
  readonly tokens: readonly HyperCoreSpotToken[];
  /** spot 余额行（`useSpotBalanceList().balances`）。 */
  readonly spotBalances: readonly HyperCoreSpotBalanceRow[];
  /** HyperCore HYPE（gas）余额；未就绪为 null（`useHyperEvmGasBalance`）。 */
  readonly hypeBalance: BigNumber | null | undefined;
  readonly refreshCoreBalances: () => Promise<void>;
}

/** 出入金会话的读源端口。 */
export interface FundsAccountSources {
  readonly accountSummary: FundsAccountSummaryRead;
  /** 资金动作写后回读（portfolio `useRefreshAccountBalances`）；成败都调。 */
  readonly refreshAccountBalances: () => Promise<unknown>;
  readonly hyperEvm: FundsHyperEvmSources;
}

/** 端口各读的 demand：壳拿它喂三家读 hook（失焦 / 关弹窗即停订阅，ADR-0130）。 */
export interface FundsSourcesDemand {
  /** 账户摘要（只有提现要）。 */
  readonly account: MarketDataDemand;
  /** HyperEVM route 的 Spot 读：本方向给该 route 且 Core↔EVM 开闸才读。 */
  readonly hyperEvm: MarketDataDemand;
}

/**
 * 端口 demand：HyperEVM 读只给 `offersHyperEvmRoute(direction, wallet)` 的钱包（提现 = 能在 App 外
 * 动用资金；充值 = 逐笔签名），再过 Core↔EVM kill switch；账户摘要只在提现方向读。
 */
export function fundsSourcesDemand(
  direction: FundingDirection,
  wallet: Parameters<typeof offersHyperEvmRoute>[1],
  demand: MarketDataDemand,
  network: HyperCoreSpotNetworkConfig,
): FundsSourcesDemand {
  const offered = offersHyperEvmRoute(direction, wallet);
  return {
    account: direction === "withdraw" ? demand : IDLE_MARKET_DATA_DEMAND,
    hyperEvm: hyperEvmUsdcAssetDemand(
      {
        display: demand.display && offered,
        data: demand.data && offered,
      },
      network,
    ),
  };
}

/** HyperEVM route 执行所需的 HyperCore 侧余额（两条 HyperEVM 表单的入参）。 */
export interface HyperEvmRouteBalances {
  readonly coreBalance: BigNumber;
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
}

const ZERO = new BigNumber(0);

/** 端口 → HyperEVM route 资产 + 余额（USDC 定位 / 可动用额 / gas 兜底口径只此一处）。 */
export function hyperEvmSessionSources(
  direction: FundingDirection,
  wallet: Parameters<typeof offersHyperEvmRoute>[1],
  demand: MarketDataDemand,
  sources: FundsHyperEvmSources,
  network: HyperCoreSpotNetworkConfig,
): { readonly usdcAsset: CoreEvmTransferAsset | null; readonly balances: HyperEvmRouteBalances } {
  const gated = fundsSourcesDemand(direction, wallet, demand, network).hyperEvm;
  return {
    usdcAsset: hyperEvmUsdcAsset(sources.tokens, gated, network),
    balances: {
      coreBalance: hyperCoreUsdcAvailable(sources.spotBalances),
      coreHypeBalance: sources.hypeBalance ?? ZERO,
      refreshCoreBalances: sources.refreshCoreBalances,
    },
  };
}
