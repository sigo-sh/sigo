/**
 * 当前账户视角（interactive）专属的 tab 内容：Positions 的 Close All 编排、Balances 的
 * Repay / Transfer / Send 编排。写动作 hook 只在这里挂——只读视角根本不渲染这两个组件，
 * 也就不会实例化任何写意图。
 */
import { useState, type JSX, type ReactNode } from "react";
import BigNumber from "bignumber.js";

import { useAccountContext, useAccountMode, useTradingWriteEntryAction } from "@sigla/account";
import { writeReceiptDisposition } from "@sigla/account/shell";
import {
  useHyperEvmBalancesBatch,
  type CoreEvmTransferAsset,
  type CoreTokenSendSpotAsset,
} from "@sigla/funds";
import {
  linkedCoreEvmTransferAssets,
  toCoreEvmTransferAssetOptions,
  toCoreTokenSendCoinOptions,
} from "@sigla/funds/shell";
import {
  useLendingAccountState,
  useLendingRepayActions,
  useLendingWriteEntryAction,
} from "@sigla/lending";
import {
  useCloseAllPositionsAction,
  type AccountSummary,
  type CloseAllItem,
  type CloseAllMode,
  type VisiblePosition,
} from "@sigla/perps";
import {
  useRefreshAccountBalances,
  useSpotPnlBlankContext,
  type AccountActivityOrdering,
} from "@sigla/portfolio";
import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import { useHyperEvmGasBalanceState, useRefreshSpotAccount, type SpotBalance } from "@sigla/spot";

import { platformRuntime } from "@/boot/platformRuntime";
import { CoreTokenSendDialog } from "@/pages/CoreTokenSendDialog";

import { useMaskBalances } from "../../balance-privacy/useMaskBalances";
import { useCloseAllReceiptPresenter } from "../position-actions/useCloseAllReceiptPresenter";
import type { AccountActivityData } from "./accountActivityData";
import type { AccountActivityTableSorting } from "./accountActivitySorting";
import { CloseAllDialog } from "./open-orders/CloseAllDialog";
import type { AccountTableRead } from "./panel/AccountActivityReadNotice";
import { PositionsView } from "./positions/PositionsView";
import { BalancesView, type SpotBalanceTokenLookup } from "./spot/BalancesView";
import { CoreEvmTransferDialog } from "./spot/CoreEvmTransferDialog";

/** perps 账户摘要还没到时，Send 的 Perps 档先按零可用渲染，等 WS 推上来自然填满。 */
const ZERO = new BigNumber(0);

interface OwnPositionsTabProps {
  /** 已投影的可见持仓：表格、tab 计数与 Close All 共用同一份（SIGLA-352）。 */
  readonly positions: ReadonlyArray<VisiblePosition>;
  readonly summary: AccountSummary | undefined;
  readonly read: AccountTableRead;
  /** 有仓位但全被筛掉时的空态（宿主判定）；缺省 = 无仓位空态。 */
  readonly filteredEmpty: ReactNode;
  /** perps 挂单（TP/SL 摘要与编辑弹窗要读）+ 是否已有首帧。 */
  readonly perpOrders: AccountActivityData["perpOrders"];
  /** Market 筛选收窄到单一市场时的币种：Close All 弹窗据此提示「只列了这个市场」。 */
  readonly filteredCoin: string | undefined;
  /** 表头排序（有效排序 = 偏好 ?? 表默认 Position Value 降序）。 */
  readonly sorting: AccountActivityTableSorting;
}

export function OwnPositionsTab({
  positions,
  summary,
  read,
  filteredEmpty,
  perpOrders,
  filteredCoin,
  sorting,
}: OwnPositionsTabProps): JSX.Element {
  const entryAction = useTradingWriteEntryAction();
  const [closingAll, setClosingAll] = useState(false);
  const [closeAllMode, setCloseAllMode] = useState<CloseAllMode>("market");
  // 确认面身份：每次打开换一个，结果不明的提交锁只锁住那一次打开（重开即解，同保证金票）。
  const [closeAllSurface, setCloseAllSurface] = useState(0);
  const closeAllItems: ReadonlyArray<CloseAllItem> = positions;
  // 门 × 有没有持仓 × 结果不明锁 × in-flight 全在成品写动作里（ADR-0108）；确认弹窗仍由本壳挂。
  const closeAllAction = useCloseAllPositionsAction({
    items: closeAllItems,
    mode: closeAllMode,
    surface: closeAllSurface,
  });
  const closeAllUnconfirmed =
    closeAllAction.reason?.kind === "action" &&
    closeAllAction.reason.reason === "awaitingConfirmation";
  // 回执由内核分类（ADR-0311），壳只呈现：code → 文案 toast + 授权类 effect。
  const closeAllPresenter = useCloseAllReceiptPresenter(closeAllAction.isPending);

  const openCloseAll = (): void => {
    void entryAction.run().then((outcome) => {
      if (!outcome.ran) return;
      setCloseAllMode("market");
      setCloseAllSurface((surface) => surface + 1);
      setClosingAll(true);
    });
  };

  // 裁决（SIGLA-352）：**不**跟随官方「提交成功后把表格过滤器重置回 all」。官方那是它自己表格
  // 状态机的产物；我方持仓筛选是视图偏好，平完筛出的仓位已归零、表格自然空，
  // 重置只会抹掉用户的视图选择。
  const confirmCloseAll = (): void => {
    // 弹窗开着期间就绪态可能失效——run() 重验并把失效导向统一说明窗，不裸签名。
    void closeAllAction.run().then((outcome) => {
      if (!outcome.ran) {
        if (outcome.reason?.kind === "gate") setClosingAll(false);
        return;
      }
      closeAllPresenter.present(outcome.result);
      // 受理即关；未发出 / 被拒 / 结果不明留窗（处置归 account，壳不自判 status）。
      if (writeReceiptDisposition(outcome.result.status) === "close") setClosingAll(false);
    });
  };

  return (
    <>
      <PositionsView
        positions={positions}
        summary={summary}
        read={read}
        filteredEmpty={filteredEmpty}
        perpOrders={perpOrders}
        onCloseAll={openCloseAll}
        sorting={sorting}
      />
      <CloseAllDialog
        open={closingAll}
        items={closeAllItems}
        {...(filteredCoin ? { filteredCoin } : {})}
        isPending={closeAllAction.isPending}
        unconfirmed={closeAllUnconfirmed}
        mode={closeAllMode}
        onModeChange={setCloseAllMode}
        onConfirm={confirmCloseAll}
        onOpenChange={(open) => {
          if (!open) setClosingAll(false);
        }}
      />
    </>
  );
}

interface OwnBalancesTabProps {
  readonly address: Address | undefined;
  /** 已按偏好过滤的可见余额（与 tab 计数同源）。 */
  readonly visibleBalances: ReadonlyArray<SpotBalance>;
  /** 未经表格过滤的全部余额：Send 的币种候选集不该被显示偏好收窄。 */
  readonly allBalances: ReadonlyArray<SpotBalance>;
  readonly getMarkPx: (balance: SpotBalance) => string | null;
  readonly tokens: SpotBalanceTokenLookup;
  readonly hideSmall: boolean;
  readonly perpsWithdrawable: BigNumber | undefined;
  /** 有效排序（偏好 ?? 表默认 USDC Value 降序）。 */
  readonly ordering: AccountActivityOrdering;
  readonly onOrderingChange: (column: string) => void;
}

export function OwnBalancesTab({
  address,
  visibleBalances,
  allBalances,
  getMarkPx,
  tokens,
  hideSmall,
  perpsWithdrawable,
  ordering,
  onOrderingChange,
}: OwnBalancesTabProps): JSX.Element {
  const auth = useAccountContext();
  const accountMode = useAccountMode(address, ACTIVE_MARKET_DATA_DEMAND);
  const pnlBlank = useSpotPnlBlankContext(address, ACTIVE_MARKET_DATA_DEMAND);
  const lendingAccount = useLendingAccountState(address);
  const refreshSpotBalances = useRefreshSpotAccount(address);
  // Core token send 可走 perps 腿（`createCoreTokenSendPerpsAsset`）：回读要覆盖 perps 摘要，不止 spot。
  const refreshAccountBalances = useRefreshAccountBalances(address);
  // 还款成品写动作工厂（ADR-0108）：门 / 有没有欠款 / 金额合法性 / in-flight 全在它里面，
  // 壳不再自己拼 `canAttempt` 与 `guard()`。
  const repayActions = useLendingRepayActions({ refreshSpotBalances });
  const repayEntry = useLendingWriteEntryAction(repayActions.available);
  // 三态原样交给 Balances：加载中只置灰等待、读不到才报不可用；从未持有 HYPE 按 0 就绪照常可点，
  // gas 够不够交给弹窗内既有的 gas 校验按方向给出缺额。
  const gasBalance = useHyperEvmGasBalanceState(address, ACTIVE_MARKET_DATA_DEMAND);
  const coreHypeBalance = gasBalance.status === "ready" ? gasBalance.balance : null;
  const [coreEvmTransfer, setCoreEvmTransfer] = useState<{
    readonly asset: CoreEvmTransferAsset;
    readonly balance: SpotBalance;
  } | null>(null);
  const [coreTokenSend, setCoreTokenSend] = useState<CoreTokenSendSpotAsset | null>(null);
  const maskBalances = useMaskBalances();
  const tokenFor = (balance: SpotBalance) => tokens.tokenFor(balance.token) ?? null;
  // 弹窗开着时余额继续走 WS 更新，故现读权威行装配候选集，而不是钉住点击那一帧的快照。
  // 候选集只在弹窗开着时才装配（关着交 null ⇒ 空）：本组件每个 WS tick 都重渲染，而它是
  // O(余额数 × token 数) + 每行一次 asset 构造，关着的时候这笔开销纯属白烧。
  const coreTokenSendOptions = toCoreTokenSendCoinOptions(
    coreTokenSend === null ? null : { balances: allBalances, tokenFor, markPxFor: getMarkPx },
  );
  // EVM Transfer 候选集同上：现读权威余额、只在弹窗开着时装配；EVM 侧批量余额读同一把闸
  // （关着时已链接资产为空数组，批量 hook 内部按空数组禁用查询）。
  const coreEvmTransferAssets = linkedCoreEvmTransferAssets(
    coreEvmTransfer === null ? null : { balances: allBalances, tokenFor },
    platformRuntime.network,
  );
  const evmBalances = useHyperEvmBalancesBatch(coreEvmTransferAssets);
  const coreEvmTransferOptions = toCoreEvmTransferAssetOptions(
    coreEvmTransfer === null
      ? null
      : {
          balances: allBalances,
          tokenFor,
          markPxFor: getMarkPx,
          evmBalanceFor: evmBalances.balanceFor,
        },
    platformRuntime.network,
  );
  const coreTokenSendCoin =
    coreTokenSendOptions.find((option) => option.asset.tokenIndex === coreTokenSend?.tokenIndex) ??
    null;
  const initialTransferAsset =
    coreEvmTransferOptions.find(
      (option) => option.asset.tokenIndex === coreEvmTransfer?.asset.tokenIndex,
    ) ?? null;

  return (
    <>
      <BalancesView
        // 行已在共享表按偏好过滤过（与 tab 计数同源）；这里再传偏好只为空态文案，重复过滤幂等
        hideSmall={hideSmall}
        address={address}
        spotData={{ balances: visibleBalances, getMarkPx, tokens, pnlBlank }}
        repayData={{
          address,
          accountMode: accountMode.data,
          accountState: lendingAccount,
          actions: repayActions,
          entry: repayEntry,
        }}
        transferData={{
          isEnabled:
            auth.masterWallet !== null && platformRuntime.network.isCoreEvmTransferEnabled(),
          gasBalanceStatus: gasBalance.status,
          onTransfer: (asset, balance) => setCoreEvmTransfer({ asset, balance }),
        }}
        sendData={{
          isEnabled: auth.masterWallet !== null,
          isMasterRequired: auth.masterWallet === null,
          onSend: (asset) => setCoreTokenSend(asset),
        }}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
      />
      {coreEvmTransfer && coreHypeBalance && initialTransferAsset ? (
        <CoreEvmTransferDialog
          key={coreEvmTransfer.asset.tokenIndex}
          open
          initialAsset={initialTransferAsset}
          assetOptions={coreEvmTransferOptions}
          coreHypeBalance={coreHypeBalance}
          refreshCoreBalances={refreshSpotBalances}
          maskBalances={maskBalances}
          onOpenChange={(open) => {
            if (!open) setCoreEvmTransfer(null);
          }}
        />
      ) : null}
      {coreTokenSendCoin ? (
        <CoreTokenSendDialog
          key={coreTokenSendCoin.asset.tokenIndex}
          open
          initialCoin={coreTokenSendCoin}
          coinOptions={coreTokenSendOptions}
          perpsWithdrawable={perpsWithdrawable ?? ZERO}
          accountMode={accountMode.data}
          refreshBalances={refreshAccountBalances}
          maskBalances={maskBalances}
          onOpenChange={(open) => {
            if (!open) setCoreTokenSend(null);
          }}
        />
      ) : null}
    </>
  );
}
