/**
 * useDepositSession —— 充值会话（web 弹窗宿主 / mobile 充值屏共用的唯一编排）。
 *
 * 与 {@link useWithdrawSession} 同构：HyperEVM 资产 → capability 选择 → CCTP 报价 → 手动桥 / HyperEVM
 * 充值 mutation → 钱包余额（MAX）→ Deposit Flow，外加自动桥的**阻断门**（`autoBridgeAllowed`，此前两壳
 * 各写一遍 `depositFlowBlocksNewDeposit && withdrawalFlowBlocksAutoDeposit`）。统一口径：
 * - 进行中的 mutation 一律不 reset（reset 摘掉观察者，之后的拒签就收不到「Nothing was sent」）；
 * - 签名中留在表单（CTA 承载签名态，HyperEVM 两签的子步骤见 `signingStep`），签名之后才切阶段页；
 * - 渲染分支的顺序只在 {@link depositSessionView} 判一次。
 *
 * 自动桥本身（web `useEmbeddedAutoDeposit` + 武装 / mobile 到账确认桥）形态不同，仍归壳：壳把
 * `autoBridgeAllowed` 与自己的在场 / 武装条件相与后喂进去，并在换 route / 资产时一并清掉自己的桥。
 */
import type { UseMutationResult } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { signsSilently } from "@sigla/account/server";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import {
  depositFlowBlocksNewDeposit,
  type DepositFlowSigningStep,
} from "../../../domain/deposit-flow/DepositFlow";
import type { FundingCapability } from "../../../domain/funding-capability/FundingCapability";
import {
  fundingRouteQuote,
  type FundingRouteQuote,
} from "../../../domain/funding-quote/fundingRouteQuote";
import type {
  FundingRoute,
  FundingRouteId,
  HyperEvmFundingRoute,
} from "../../../domain/FundingRoute";
import { withdrawalFlowBlocksAutoDeposit } from "../../../domain/withdrawal-flow/WithdrawalFlow";
import type { DepositResult, DepositWallet } from "../../../infrastructure/deposit/DepositExecutor";
import {
  hyperEvmSessionSources,
  type FundsAccountSources,
  type HyperEvmRouteBalances,
} from "../funds-session/fundsAccountSources";
import { useCctpDepositFee } from "../useCctpDepositFee";
import {
  useFundingCapabilitySelection,
  type FundingCapabilitySelection,
} from "../useFundingCapabilitySelection";
import { useWalletUsdcBalance } from "../useWalletUsdcBalance";
import {
  useWithdrawalFlowView,
  type WithdrawalFlowView,
} from "../withdrawal-flow/useWithdrawalFlow";
import { selectedHyperEvmRoute } from "../withdrawal-flow/useWithdrawSession";
import { useDeposit } from "./useDeposit";
import { useDepositFlow, type DepositFlowControl, type DepositFlowView } from "./useDepositFlow";
import { useHyperEvmDeposit } from "./useHyperEvmDeposit";

/** tx 上链之后的 Flow（签名中由表单 CTA 承载，阶段页不接 `signing`）。 */
export type SettledDepositFlowView = DepositFlowView & {
  readonly phase: Exclude<DepositFlowView["phase"], "signing">;
};

function isSettledDepositFlow(flow: DepositFlowView): flow is SettledDepositFlowView {
  return flow.phase !== "signing";
}

export type DepositMutation = Pick<
  UseMutationResult<DepositResult, Error, string>,
  "mutate" | "reset" | "isPending" | "error" | "variables"
>;
export type HyperEvmDepositMutation = Pick<
  UseMutationResult<`0x${string}`, Error, string>,
  "mutate" | "reset" | "isPending" | "error"
>;

export interface UseDepositSessionOptions {
  readonly address: Address | null | undefined;
  /** 发起充值的 master 钱包（HL bridge 按发送方入账）；未就绪 null。 */
  readonly wallet: DepositWallet | null;
  /** 壳的在场信号（web = 弹窗开着；mobile = 屏 demand）：表单专属读（钱包余额 / HyperEVM 读）随它开关。 */
  readonly demand: MarketDataDemand;
  /**
   * route / 报价读的在场信号；缺省 `demand.data`。web 自动桥武装后关着弹窗也要保持新鲜，传
   * `open || armed`。
   */
  readonly active?: boolean;
  readonly sources: Pick<FundsAccountSources, "hyperEvm">;
  readonly requestedCoin?: string | null;
}

/** 壳按它渲染分支；顺序见 {@link depositSessionView}。 */
export type DepositSessionView =
  /** 签名之后的 Flow 阶段页（入账中 / 较慢 / 已到账 / 已回滚）。 */
  | { readonly kind: "flow"; readonly flow: SettledDepositFlowView }
  /** 请求资产 / route / CCTP 报价未定：铺骨架，不按占位 route 排版或启动执行。 */
  | { readonly kind: "resolving" }
  | { readonly kind: "unavailable" }
  /** Unit 资产：只生成收款地址，不碰 USDC 专属执行。 */
  | { readonly kind: "unit"; readonly capability: FundingCapability }
  /** USDT 兑换充值：编排自己的三步进度。 */
  | { readonly kind: "usdt-swap"; readonly capability: FundingCapability }
  | { readonly kind: "hyperevm"; readonly route: HyperEvmFundingRoute }
  /** 静默签名钱包：收款地址 + 到账自动桥（ADR-0043 B1）。 */
  | { readonly kind: "auto-bridge" }
  /** 逐笔签名钱包：输金额手动桥。 */
  | { readonly kind: "manual" };

export interface DepositSessionActions {
  readonly changeRoute: (routeId: FundingRouteId) => void;
  readonly changeAsset: (symbol: string) => void;
  /** 结束 Flow（已到账 / 已回滚后的 Deposit more · Try again · Done）并清进行态。 */
  readonly finish: () => void;
  /** 离开 / 关弹窗：清进行态；Flow 不受影响。 */
  readonly dismiss: () => void;
}

export interface DepositSession {
  readonly view: DepositSessionView;
  readonly selection: FundingCapabilitySelection;
  readonly route: FundingRoute;
  readonly asset: string;
  /** 静默签名钱包（自动桥判据 = 能否不打扰用户地发起转账，不是钱包身份）。 */
  readonly canAutoBridge: boolean;
  /**
   * 自动桥阻断门：静默签名 · 非 USDT 兑换（会与兑换编排的 deposit 腿抢同一笔余额）· route 已定（占位
   * route 会走错桥）· 没有未到账的充值（同一账户至多一条 Flow）· 没有在途提现（到账 USDC 会被整额桥回，
   * ADR-0160 决策 5）。壳再与自己的在场 / 武装条件相与。
   */
  readonly autoBridgeAllowed: boolean;
  /** CCTP 报价 wire 串；未到为 null（不猜默认费）。 */
  readonly cctpFeeUsdc: string | null;
  readonly feeError: Error | null;
  readonly quote: FundingRouteQuote | null;
  /** 手动桥 MAX 数据源（Arbitrum 钱包 USDC）；只在手动桥分支读。 */
  readonly walletBalance: BigNumber | null;
  readonly deposit: DepositMutation;
  readonly hyperEvmDeposit: HyperEvmDepositMutation;
  /** HyperEVM 两签（approve → deposit）当前子步骤；非签名阶段 null。 */
  readonly signingStep: DepositFlowSigningStep | null;
  readonly hyperEvmBalances: HyperEvmRouteBalances;
  readonly flow: DepositFlowView | null;
  /** 签名 / 广播在途（壳的离开守卫；自动桥在途由壳另并）。 */
  readonly pending: boolean;
  readonly actions: DepositSessionActions;
}

/** 会话编排的输入（真实 hook 与 `@sigla/funds/testing` 替身各自读出）。 */
export interface DepositSessionParts {
  readonly wallet: DepositWallet | null;
  readonly selection: FundingCapabilitySelection;
  readonly fee: {
    readonly data: BigNumber | null | undefined;
    readonly isPending: boolean;
    readonly error: Error | null;
  };
  readonly walletBalance: BigNumber | undefined;
  readonly deposit: DepositMutation;
  readonly hyperEvmDeposit: HyperEvmDepositMutation;
  readonly hyperEvmBalances: HyperEvmRouteBalances;
  readonly depositFlow: DepositFlowControl;
  readonly withdrawalFlow: WithdrawalFlowView | null;
}

export function depositCanAutoBridge(wallet: DepositWallet | null): boolean {
  return wallet !== null && signsSilently(wallet);
}

/** 渲染分支的唯一判定。 */
export function depositSessionView(
  parts: Pick<DepositSessionParts, "wallet" | "selection" | "fee" | "depositFlow">,
): DepositSessionView {
  const { selection, fee } = parts;
  const flow = parts.depositFlow.flow;
  // 签名中由表单 CTA 承载（HyperEVM 两签 CTA 按子步骤显示）；tx 上链后才切阶段页。
  if (flow !== null && isSettledDepositFlow(flow)) return { kind: "flow", flow };
  if (
    selection.isRequestedAssetPending ||
    selection.isRouteResolving ||
    (selection.capability?.route != null && selection.route.id === "cctp" && fee.isPending)
  ) {
    return { kind: "resolving" };
  }
  if (selection.isUnavailable) return { kind: "unavailable" };
  const capability = selection.capability;
  if (capability?.kind === "unit-deposit") return { kind: "unit", capability };
  if (capability?.kind === "usdt-swap") return { kind: "usdt-swap", capability };
  const hyperEvmRoute = selectedHyperEvmRoute(selection.route);
  if (hyperEvmRoute !== null) return { kind: "hyperevm", route: hyperEvmRoute };
  return depositCanAutoBridge(parts.wallet) ? { kind: "auto-bridge" } : { kind: "manual" };
}

/** 会话编排（纯）：读源 → 渲染分支 + 自动桥阻断门 + 重置规则。 */
export function composeDepositSession(parts: DepositSessionParts): DepositSession {
  const { selection, fee, deposit, hyperEvmDeposit, depositFlow } = parts;
  const flow = depositFlow.flow;
  const cctpFeeUsdc = fee.data?.toFixed() ?? null;
  // 进行中不 reset：reset 摘掉观察者，钱包之后拒签时表单就收不到「Nothing was sent」。
  const dismiss = () => {
    if (!deposit.isPending) deposit.reset();
    if (!hyperEvmDeposit.isPending) hyperEvmDeposit.reset();
  };
  return {
    view: depositSessionView(parts),
    selection,
    route: selection.route,
    asset: selection.asset,
    canAutoBridge: depositCanAutoBridge(parts.wallet),
    autoBridgeAllowed:
      depositCanAutoBridge(parts.wallet) &&
      selection.capability?.kind !== "usdt-swap" &&
      !selection.isRouteResolving &&
      !depositFlowBlocksNewDeposit(flow?.phase ?? null) &&
      !withdrawalFlowBlocksAutoDeposit(parts.withdrawalFlow?.phase ?? null),
    cctpFeeUsdc,
    feeError: fee.error,
    // HyperEVM route 走专属表单自己的校验，报价恒 null；CCTP 费未到同样 null。
    quote: fundingRouteQuote(selection.route, "deposit", cctpFeeUsdc),
    walletBalance: parts.walletBalance ?? null,
    deposit,
    hyperEvmDeposit,
    signingStep: flow?.phase === "signing" ? flow.signingStep : null,
    hyperEvmBalances: parts.hyperEvmBalances,
    flow,
    pending: deposit.isPending || hyperEvmDeposit.isPending,
    actions: {
      // 换 route = 换 fee / 最低额 / executor；换资产 = 换执行族：上一轮的写状态就此作废。
      changeRoute: (routeId) => {
        dismiss();
        selection.selectRoute(routeId);
      },
      changeAsset: (symbol) => {
        dismiss();
        selection.selectAsset(symbol);
      },
      finish: () => {
        depositFlow.finish();
        dismiss();
      },
      dismiss,
    },
  };
}

/** 手动桥 MAX 只在逐笔签名、非 HyperEVM 分支有用（HyperEVM 表单读自己的余额）。 */
export function depositWalletBalanceAddress(
  address: Address | null | undefined,
  wallet: DepositWallet | null,
  route: FundingRoute,
  demand: MarketDataDemand,
): Address | null {
  return demand.data && !depositCanAutoBridge(wallet) && route.id !== "hyperevm"
    ? (address ?? null)
    : null;
}

export function useDepositSession({
  address,
  wallet,
  demand,
  active = demand.data,
  sources,
  requestedCoin = null,
}: UseDepositSessionOptions): DepositSession {
  const { network } = usePlatformRuntime();
  const hyperEvm = hyperEvmSessionSources("deposit", wallet, demand, sources.hyperEvm, network);
  const selection = useFundingCapabilitySelection("deposit", {
    enabled: active,
    hyperEvmUsdcAsset: hyperEvm.usdcAsset,
    // master 地址喂 USDT 兑换充值的放量白名单门（SIGLA-880）。
    account: address ?? null,
    requestedCoin,
  });
  const route = selection.route;
  const fee = useCctpDepositFee(route, active);
  const cctpFeeUsdc = fee.data?.toFixed() ?? null;
  const deposit = useDeposit({ wallet, route, cctpFeeUsdc });
  // 挂会话而非表单：deposit tx 发出后表单让位入账页，拒签结束 Flow 后表单重挂，仍要读到本 mutation 的错误。
  const hyperEvmDeposit = useHyperEvmDeposit({ wallet, route: selectedHyperEvmRoute(route) });
  const { data: walletBalance } = useWalletUsdcBalance({
    address: depositWalletBalanceAddress(address, wallet, route, demand),
    route,
  });
  const depositFlow = useDepositFlow(address);
  // 提现 Flow 只读投影：到账检测由提现宿主持有，这里只拿来挡自动桥（ADR-0160 决策 5）。
  const withdrawalFlow = useWithdrawalFlowView(address);
  return composeDepositSession({
    wallet,
    selection,
    fee,
    walletBalance,
    deposit,
    hyperEvmDeposit,
    hyperEvmBalances: hyperEvm.balances,
    depositFlow,
    withdrawalFlow,
  });
}
