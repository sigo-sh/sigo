/**
 * useWithdrawSession —— 提现会话（web 弹窗宿主 / mobile 提现屏共用的唯一编排）。
 *
 * 收进来的是两壳此前各拼一份、已漂移的装配：HyperEVM 资产 → capability 选择 → 账户模式 → USDC 提现
 * 会话（写后回读）→ HyperEVM 提现 mutation → Withdrawal Flow，以及围着它们的重置规则。统一口径：
 * - **进行中的 mutation 一律不 reset**：reset 会摘掉观察者，之后的钱包拒签 / 闸错误就收不到了
 *   （此前 web 的 Withdraw more / 换 route 会硬 reset）；
 * - **签名中留在表单**：Flow 的 `signing` 阶段由表单 CTA 承载，只有签名之后的阶段（处理中 / 较慢 /
 *   确认中 / 无法确认 / 已到账）才切阶段页（此前 web 从签名起就切）；
 * - 渲染分支的顺序只在 {@link withdrawSessionView} 判一次。
 *
 * 壳保留：登录 / 鉴权门、只读账户提示、JSX 渲染、弹窗开关 / 路由返回、离开守卫。perps / spot /
 * portfolio 的读经 {@link FundsAccountSources} 端口注入（funds 不依赖它们）。
 */
import type { UseMutationResult } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { useAccountMode } from "@sigla/account";
import { isUnifiedBalanceMode } from "@sigla/account/server";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import type { FundingCapability } from "../../../domain/funding-capability/FundingCapability";
import type {
  FundingRoute,
  FundingRouteId,
  HyperEvmFundingRoute,
} from "../../../domain/FundingRoute";
import type { FundsActionWallet } from "../../../infrastructure/FundsExchangeClient";
import {
  hyperEvmSessionSources,
  type FundsAccountSources,
  type HyperEvmRouteBalances,
} from "../funds-session/fundsAccountSources";
import {
  useFundingCapabilitySelection,
  type FundingCapabilitySelection,
} from "../useFundingCapabilitySelection";
import { useHyperEvmWithdraw, type HyperEvmWithdrawSubmission } from "./useHyperEvmWithdraw";
import { useUsdcWithdraw, type UsdcWithdraw } from "./useUsdcWithdraw";
import {
  useWithdrawalFlow,
  type WithdrawalFlowControl,
  type WithdrawalFlowView,
} from "./useWithdrawalFlow";

/** 签名之后的 Flow（签名中由表单 CTA 承载，阶段页不接 `signing`）。 */
export type SettledWithdrawalFlowView = WithdrawalFlowView & {
  readonly phase: Exclude<WithdrawalFlowView["phase"], "signing">;
};

function isSettledWithdrawalFlow(flow: WithdrawalFlowView): flow is SettledWithdrawalFlowView {
  return flow.phase !== "signing";
}

export type HyperEvmWithdrawMutation = Pick<
  UseMutationResult<HyperEvmWithdrawSubmission, Error, string>,
  "mutate" | "reset" | "isPending" | "error" | "variables"
>;

export interface UseWithdrawSessionOptions {
  /** master 地址；未就绪 undefined。 */
  readonly address: Address | undefined;
  /** 签资金 action 的 master 钱包；未就绪 null。 */
  readonly wallet: FundsActionWallet | null;
  /** 壳的在场信号（web = 弹窗开着；mobile = 屏 demand）：关着时不发报价 / capability 读。 */
  readonly demand: MarketDataDemand;
  readonly sources: FundsAccountSources;
  /** 入口预选的币（mobile 深链 `?asset=`）。 */
  readonly requestedCoin?: string | null;
}

/** 壳按它渲染分支；顺序见 {@link withdrawSessionView}。 */
export type WithdrawSessionView =
  /** 签名之后的 Flow 阶段页。 */
  | { readonly kind: "flow"; readonly flow: SettledWithdrawalFlowView }
  /** 请求资产 / route / CCTP 报价未定：铺骨架，避免先画占位表单再整块跳。 */
  | { readonly kind: "resolving" }
  /** fail closed：当前资产没有可执行 capability。 */
  | { readonly kind: "unavailable" }
  /** Unit 资产（独立执行族，不依赖账户模式 / USDC 上限）。 */
  | { readonly kind: "unit"; readonly capability: FundingCapability }
  /** HyperEVM route（`sendAsset` 直接从 spot 扣，不依赖账户模式 / USDC 上限）。 */
  | { readonly kind: "hyperevm"; readonly route: HyperEvmFundingRoute }
  /** 账户模式 / 余额读失败：提现暂停，可重试。 */
  | {
      readonly kind: "account-error";
      readonly reason: "mode" | "balance";
      readonly retry: () => void;
    }
  /** 账户模式或余额尚未解析：不铺 max=0 的死表单。 */
  | { readonly kind: "balance-resolving" }
  /** CCTP / Legacy USDC 表单。 */
  | { readonly kind: "usdc"; readonly maxUsdc: BigNumber };

export interface WithdrawSessionActions {
  readonly changeRoute: (routeId: FundingRouteId) => void;
  readonly changeAsset: (symbol: string) => void;
  /** 已到账后「Withdraw more」：结束 Flow、回到空表单。 */
  readonly withdrawMore: () => void;
  /** 已到账后「Done」：结束 Flow 并清进行态（壳再关弹窗 / 返回）。 */
  readonly done: () => void;
  /** 等到账超阈值后放弃跟踪（SIGLA-944）。 */
  readonly endTracking: () => void;
  /** 离开 / 关弹窗：清进行态与「没发出」结论；Flow 不受影响。 */
  readonly dismiss: () => void;
}

export interface WithdrawSession {
  readonly view: WithdrawSessionView;
  readonly selection: FundingCapabilitySelection;
  readonly route: FundingRoute;
  readonly asset: string;
  readonly withdraw: UsdcWithdraw;
  /** USDC 写错误；核实确认没发出时让位 `notSent`（结果未知的错误已被结论取代）。 */
  readonly withdrawError: Error | null;
  readonly hyperEvmWithdraw: HyperEvmWithdrawMutation;
  /** HyperEVM 写错误；同上让位 `notSent`。 */
  readonly hyperEvmWithdrawError: Error | null;
  readonly hyperEvmBalances: HyperEvmRouteBalances;
  readonly flow: WithdrawalFlowView | null;
  readonly notSent: boolean;
  /** 读闸 / 签名 / 提交在途（壳的离开守卫）。 */
  readonly pending: boolean;
  readonly actions: WithdrawSessionActions;
}

interface AccountModeRead {
  readonly data: Parameters<typeof isUnifiedBalanceMode>[0] | undefined;
  readonly isError: boolean;
  readonly refetch: () => unknown;
}

/** 会话编排的输入（真实 hook 与 `@sigla/funds/testing` 替身各自读出）。 */
export interface WithdrawSessionParts {
  readonly selection: FundingCapabilitySelection;
  readonly accountMode: AccountModeRead;
  readonly sources: FundsAccountSources;
  readonly withdraw: UsdcWithdraw;
  readonly hyperEvmWithdraw: HyperEvmWithdrawMutation;
  readonly hyperEvmBalances: HyperEvmRouteBalances;
  readonly withdrawalFlow: WithdrawalFlowControl;
}

/** 账户模式 → 是否统一余额；未解析为 null（不猜默认模式、不放行签名）。 */
export function withdrawIsUnified(mode: AccountModeRead["data"]): boolean | null {
  return mode === undefined ? null : isUnifiedBalanceMode(mode);
}

/** 当前 route 是 HyperEVM 时给它，否则 null（HyperEVM mutation 不对着别的 route 建 Flow）。 */
export function selectedHyperEvmRoute(route: FundingRoute): HyperEvmFundingRoute | null {
  return route.id === "hyperevm" ? route : null;
}

/** 渲染分支的唯一判定。 */
export function withdrawSessionView(
  parts: Pick<
    WithdrawSessionParts,
    "selection" | "accountMode" | "sources" | "withdraw" | "withdrawalFlow"
  >,
): WithdrawSessionView {
  const { selection, accountMode, sources, withdraw } = parts;
  const flow = parts.withdrawalFlow.flow;
  // 签名中由表单 CTA 承载；签名之后才切阶段页（进行中重进看到的是进度，不是第二张表单）。
  if (flow !== null && isSettledWithdrawalFlow(flow)) return { kind: "flow", flow };
  if (
    selection.isRequestedAssetPending ||
    selection.isRouteResolving ||
    (selection.capability?.route != null && withdraw.isQuoteResolving)
  ) {
    return { kind: "resolving" };
  }
  if (selection.isUnavailable) return { kind: "unavailable" };
  const capability = selection.capability;
  if (capability?.kind === "unit-withdraw") return { kind: "unit", capability };
  const hyperEvmRoute = selectedHyperEvmRoute(selection.route);
  if (hyperEvmRoute !== null) return { kind: "hyperevm", route: hyperEvmRoute };
  if (accountMode.isError) {
    return { kind: "account-error", reason: "mode", retry: () => void accountMode.refetch() };
  }
  if (sources.accountSummary.isError) {
    return {
      kind: "account-error",
      reason: "balance",
      retry: () => void sources.accountSummary.refetch(),
    };
  }
  if (withdraw.maxUsdc === null) return { kind: "balance-resolving" };
  return { kind: "usdc", maxUsdc: withdraw.maxUsdc };
}

/** 会话编排（纯）：读源 → 渲染分支 + 重置规则。 */
export function composeWithdrawSession(parts: WithdrawSessionParts): WithdrawSession {
  const { selection, withdraw, hyperEvmWithdraw, withdrawalFlow } = parts;
  const notSent = withdrawalFlow.notSent;
  // 进行中不 reset：reset 会摘掉观察者，之后的拒签 / 闸错误就收不到了（`withdraw.reset` 自带同一守卫）。
  const dismiss = () => {
    withdraw.reset();
    if (!hyperEvmWithdraw.isPending) hyperEvmWithdraw.reset();
    withdrawalFlow.dismissNotSent();
  };
  const finish = () => {
    withdrawalFlow.finish();
    dismiss();
  };
  return {
    view: withdrawSessionView(parts),
    selection,
    route: selection.route,
    asset: selection.asset,
    withdraw,
    withdrawError: notSent ? null : withdraw.error,
    hyperEvmWithdraw,
    hyperEvmWithdrawError: notSent ? null : hyperEvmWithdraw.error,
    hyperEvmBalances: parts.hyperEvmBalances,
    flow: withdrawalFlow.flow,
    notSent,
    pending: withdraw.pending || hyperEvmWithdraw.isPending,
    actions: {
      // 换 route = 换 fee / 最低额 / executor；换资产 = 换执行族：上一轮的错误与进度就此作废。
      changeRoute: (routeId) => {
        dismiss();
        selection.selectRoute(routeId);
      },
      changeAsset: (symbol) => {
        dismiss();
        selection.selectAsset(symbol);
      },
      withdrawMore: finish,
      done: finish,
      endTracking: () => {
        withdrawalFlow.endTracking();
        dismiss();
      },
      dismiss,
    },
  };
}

export function useWithdrawSession({
  address,
  wallet,
  demand,
  sources,
  requestedCoin = null,
}: UseWithdrawSessionOptions): WithdrawSession {
  const { network } = usePlatformRuntime();
  const hyperEvm = hyperEvmSessionSources("withdraw", wallet, demand, sources.hyperEvm, network);
  const selection = useFundingCapabilitySelection("withdraw", {
    enabled: demand.data,
    hyperEvmUsdcAsset: hyperEvm.usdcAsset,
    requestedCoin,
  });
  // 账户模式决定执行分叉与可提口径：unified / portfolioMargin 跳 spot→perp 划转、直接 withdraw3。
  const accountMode = useAccountMode(address, demand);
  const withdraw = useUsdcWithdraw({
    route: selection.route,
    enabled: demand.data,
    account: sources.accountSummary.data,
    isUnified: withdrawIsUnified(accountMode.data),
    afterWrite: () => void sources.refreshAccountBalances(),
  });
  // 挂会话而非表单：签名后表单让位阶段页、拒签后重挂，仍要读到本 mutation 的错误。
  const hyperEvmWithdraw = useHyperEvmWithdraw({
    wallet,
    route: selectedHyperEvmRoute(selection.route),
  });
  const withdrawalFlow = useWithdrawalFlow(address);
  return composeWithdrawSession({
    selection,
    accountMode,
    sources,
    withdraw,
    hyperEvmWithdraw,
    hyperEvmBalances: hyperEvm.balances,
    withdrawalFlow,
  });
}
