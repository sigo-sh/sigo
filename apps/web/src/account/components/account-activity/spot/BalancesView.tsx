/**
 * BalancesView — spot 余额 tab 面板。
 * 列（官方序）：Asset / Total Balance / Available Balance / USDC Value / PNL (ROE%) /
 *     Send / Transfer / Repay / Contract（列头叫 `Transfer`，单元格按钮文案是 `Transfer to/from EVM`）。
 * Filter：hideSmall prop（USDC Value < 1 隐藏，同时决定空态文案），toggle 由调用方渲染在 tab 行。
 * 数据源：spotState WS / spotClearinghouseState HTTP 的完整精度余额 + spotAssetCtxs WS 的 markPx 估值（SIGLA-64）。
 * `readOnly`（第三方地址视角）：去掉 Transfer / Send / Repay 列、分享与切市场入口。
 * `perpUsdcBalance`：宿主给出 perp 侧 USDC 时多一行 `USDC (Perps)`（官方同文；vault 视角）；
 *     USDC 行（perp + spot）恒钉表顶，其余行才参与排序。
 */
import { useState, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import type { CoreEvmTransferAsset, CoreTokenSendSpotAsset } from "@sigla/funds";
import { toCoreEvmTransferAvailability, toCoreTokenSendAsset } from "@sigla/funds/shell";
import type { AccountActivityOrdering, PortfolioAssetContract } from "@sigla/portfolio";
import { resolvePortfolioAssetContracts, sortAccountActivityRows } from "@sigla/portfolio/shell";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatOfficialQuote,
  formatSignedPercent,
  withThousands,
  worstFreshness,
  type Address,
} from "@sigla/shared-kernel";
import {
  useSpotAssetCtxsFreshness,
  useSpotBalanceList,
  type HyperEvmGasBalanceState,
  type SpotBalance,
  type SpotMarket,
  type SpotPnlBlankContext,
  type SpotShareSnapshot,
  type SpotTokenMetadata,
} from "@sigla/spot";
import { selectSpotMarket, spotShareSnapshotsOf } from "@sigla/spot/shell";
import { BALANCE_MASK, maskBalance } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { Icon } from "@sigla/uikit/ui/icon";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import externalLinkIcon from "@/assets/icons/external-link.svg";
import { platformRuntime } from "@/boot/platformRuntime";
import { CoreTokenSendAction } from "@/pages/CoreTokenSendAction";
import { FreshnessFrame } from "@/platform/realtime/FreshnessMark";

import { useMaskBalances } from "../../../balance-privacy/useMaskBalances";
import {
  AccountActivityTable,
  PnlRoeHeaderTip,
  type AccountActivityColumn,
} from "../AccountActivityTable";
import { sortableTableHeader } from "../buildSortableTableHeader";
import { AccountActivityEmptyRows } from "../panel/AccountActivityEmptyRows";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "../panel/accountActivityTableFormatting";
import { PerformanceShareDialog } from "../performanceShare";
import {
  pinUsdcRowsFirst,
  selectVisibleSpotBalances,
  SMALL_BALANCE_THRESHOLD,
  SPOT_USDC_TOKEN_INDEX,
} from "./balanceVisibility";
import { ContractCell } from "./ContractCell";
import {
  PERP_USDC_LABEL,
  perpUsdcAmount,
  type PerpUsdcBalance,
  type PerpUsdcBalanceRow,
} from "./perpUsdcBalance";
import { RepayBalanceControl, type RepayViewData } from "./RepayBalanceControl";

/**
 * 本视图对「按 token 反查拓扑」的全部需求，逐条列出而非收一个具体类：
 * `SpotTokenDirectory<SpotMarket, SpotTokenMetadata>` 结构性满足它，替身也只需实现这四条。
 */
export interface SpotBalanceTokenLookup {
  readonly weiDecimalsFor: (token: number) => number | undefined;
  /** token 元数据；Contract 列取它的 `tokenId`（token 级属性，不经市场反查）。 */
  readonly tokenFor: (token: number) => SpotTokenMetadata | undefined;
  /** BASE/USDC 市场；分享卡片要拿它做精度格式化。 */
  readonly usdcMarketFor: (token: number) => SpotMarket | undefined;
  readonly hasUsdcMarket: (token: number) => boolean;
}

interface SpotBalancesViewData {
  readonly balances: ReadonlyArray<SpotBalance>;
  /** 当帧 USDC 估值价（markPx 口径 SIGLA-64；无直报价经 quote 一跳折算 SIGLA-1249）。 */
  readonly getMarkPx: (balance: SpotBalance) => string | null;
  /** PNL 留空规则的账户侧输入；缺省（第三方视角）只按 `entryNtl == 0` 留空。 */
  readonly pnlBlank?: SpotPnlBlankContext;
  /** 拓扑反查：weiDecimals / 元数据 / Contract / 有没有 USDC 市场全走它，O(1)。 */
  readonly tokens: SpotBalanceTokenLookup;
}

interface CoreEvmTransferViewData {
  /** master wallet 在场且 Core↔EVM 开关打开；gas 余额另由 `gasBalanceStatus` 判定。 */
  readonly isEnabled: boolean;
  /**
   * HyperEVM HYPE gas 余额三态：`loading` 按钮置灰中性等待（不报不可用）；`unavailable` 出不可用原因；
   * `ready`（含从未持有 HYPE 的 0）可点，gas 够不够交给弹窗内 gas 校验。
   */
  readonly gasBalanceStatus: HyperEvmGasBalanceState["status"];
  readonly onTransfer: (asset: CoreEvmTransferAsset, balance: SpotBalance) => void;
}

interface CoreTokenSendViewData {
  readonly isEnabled: boolean;
  /** 没有 master wallet（如仅有 agent 授权）——本能力是 user-signed，agent key 发不出去。 */
  readonly isMasterRequired: boolean;
  readonly onSend: (asset: CoreTokenSendSpotAsset, balance: SpotBalance) => void;
}

interface BalancesViewProps {
  readonly hideSmall: boolean;
  /** perp 侧 USDC（已按 Asset 筛选 / 小额隐藏过滤）；null 或缺省 = 不出这一行。 */
  readonly perpUsdcBalance?: PerpUsdcBalance | null;
  /** 第三方地址视角：不渲染任何写入口（Transfer / Send / Repay / 分享 / 切市场）。 */
  readonly readOnly?: boolean;
  readonly address: Address | undefined;
  readonly spotData: SpotBalancesViewData;
  /** 有效排序（偏好 ?? 表默认 USDC Value 降序）。 */
  readonly ordering: AccountActivityOrdering;
  /** 点列头（同列升 ↔ 降、换列从升序起，由宿主算下一份排序）。 */
  readonly onOrderingChange: (column: string) => void;
  readonly repayData?: RepayViewData;
  readonly transferData?: CoreEvmTransferViewData;
  readonly sendData?: CoreTokenSendViewData;
}

interface BalanceAmountCellProps {
  readonly amount: BigNumber;
  readonly balance: SpotBalance;
  readonly decimals: number | null;
  /** 隐私模式：余额打码。 */
  readonly maskBalances: boolean;
}

function formatAmount(bn: BigNumber, decimals: number): string {
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 余额是 token 数量（按 weiDecimals 截断），不属 ADR-0132 quote 金额四门
  return withThousands(bn.toFixed(decimals, BigNumber.ROUND_DOWN));
}

/**
 * USDC Value 列：只读对账列，按 ADR-0132 应归镜像门（HALF_UP），但仓内唯一官方样本
 * （trade-matrix R2 / SIGLA-703：官方 `Total 634.53736719 → $634.53`）与 HALF_UP 相悖、与 DOWN 相符，
 * 方向未经 spike 实测，本票（SIGLA-737）不改判——保留现行 DOWN，待对账后再归门。
 */
function formatUsdc(bn: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- 方向待官方实测（见上注），暂不进四门
  return `$${withThousands(bn.toFixed(2, BigNumber.ROUND_DOWN))}`;
}

/** PNL：镜像权威值门（HALF_UP）；符号在 `$` 外侧，套不上 withQuoteSign，故绝对值进门、符号手拼。 */
function formatPnlUsdc(pnl: BigNumber): string {
  const sign = pnl.isNegative() ? "-" : "+";
  return `${sign}$${formatOfficialQuote(pnl.abs())}`;
}

function PnlCell({
  pnl,
  roe,
  shareSnapshot,
  onShare,
}: {
  readonly pnl: BigNumber | null;
  readonly roe: BigNumber | null;
  readonly shareSnapshot: SpotShareSnapshot | null;
  readonly onShare: ((snapshot: SpotShareSnapshot) => void) | undefined;
}) {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();
  if (pnl === null || roe === null) {
    return <span className="text-muted-foreground">{MISSING_ACCOUNT_ACTIVITY_VALUE}</span>;
  }
  // 隐私模式：值/百分比遮成掩码，丢掉涨跌色与分享入口（不泄露方向，同持仓表 PNL 格）。
  if (maskBalances) return <span>{BALANCE_MASK}</span>;
  const isPos = pnl.isGreaterThanOrEqualTo(0);
  // 走配色档语义色（涨=long / 跌=short），随用户配色档+冷暖涨跌轴生效；勿硬编码绿红。
  const color = isPos ? "text-long" : "text-short";
  // ROE 符号与 Positions 表的 `pnlCellDisplay.roeText` 同口径（零按非负展示，SIGLA-1288）。
  const text = `${formatPnlUsdc(pnl)} (${withThousands(formatSignedPercent(roe, 1))}%)`;
  if (shareSnapshot === null || onShare === undefined) return <span className={color}>{text}</span>;

  return (
    <FlatButton
      type="button"
      variant="ghost"
      size="small"
      data-testid="spot-share"
      aria-label={`${shareSnapshot.displayName}: ${t`Share spot performance`}`}
      rightIcon={<Icon icon={externalLinkIcon} className={cn("size-3", color)} aria-hidden />}
      onClick={() => onShare(shareSnapshot)}
    >
      <span className={color}>{text}</span>
    </FlatButton>
  );
}

function SendBalanceControl({
  balance,
  metadata,
  sendData,
}: {
  readonly balance: SpotBalance;
  readonly metadata: SpotTokenMetadata | null;
  readonly sendData: CoreTokenSendViewData | undefined;
}) {
  const asset = toCoreTokenSendAsset(metadata);
  return (
    <CoreTokenSendAction
      asset={asset}
      coin={balance.displayName}
      availability={sendData}
      onSend={() => {
        if (asset !== null && sendData !== undefined) sendData.onSend(asset, balance);
      }}
    />
  );
}

function TransferBalanceControl({
  balance,
  metadata,
  transferData,
}: {
  readonly balance: SpotBalance;
  readonly metadata: SpotTokenMetadata | null;
  readonly transferData: CoreEvmTransferViewData | undefined;
}) {
  const { t } = useLingui();
  const availability = toCoreEvmTransferAvailability(metadata, platformRuntime.network);
  if (availability === null) {
    const reason = t`Transfer metadata is unavailable`;
    return (
      <span title={reason} className="text-muted-foreground/40 text-label">
        {reason}
      </span>
    );
  }
  // unlinked 是 token 的永久属性、用户无可操作项：对齐官方留空（其余三种为瞬时/可操作状态，保留灰字）。
  if (!availability.available && availability.reason === "unlinked") return null;
  if (!availability.available) {
    const reason = t`Token transfer metadata is invalid`;
    return (
      <span title={reason} className="text-muted-foreground/40 text-label">
        {reason}
      </span>
    );
  }
  const isGasBalanceUnavailable = transferData?.gasBalanceStatus === "unavailable";
  if (!transferData?.isEnabled || isGasBalanceUnavailable) {
    const reason = isGasBalanceUnavailable
      ? t`HyperEVM HYPE gas balance is unavailable`
      : t`HyperEVM transfers are available on testnet after connecting a master wallet`;
    return (
      <span title={reason} className="text-muted-foreground/40 text-label">
        {reason}
      </span>
    );
  }
  return (
    <FlatButton
      type="button"
      variant="link"
      size="small"
      data-testid={`core-evm-transfer-action-${availability.asset.tokenIndex}`}
      aria-label={`${t`Transfer to/from EVM`} ${balance.displayName}`}
      // gas 余额首帧未到：置灰等待，不是「不可用」（就绪后自然可点）。
      disabled={transferData.gasBalanceStatus === "loading"}
      onClick={() => transferData.onTransfer(availability.asset, balance)}
    >
      <Trans>Transfer to/from EVM</Trans>
    </FlatButton>
  );
}

/** spot USDC（token 0）Available 格的官方说明；值与格内同串，隐私模式下一并打码。 */
function UsdcAvailableCell({ amount, balance, decimals, maskBalances }: BalanceAmountCellProps) {
  if (decimals === null) {
    return <BalanceAmountCell {...{ amount, balance, decimals, maskBalances }} />;
  }
  const value = maskBalance(formatAmount(amount, decimals), maskBalances);
  const tip = (
    <Trans>
      {value} USDC is available to withdraw or transfer. Some perps may have a larger available to
      trade amount, which can be seen in the order form for that asset.
    </Trans>
  );
  return (
    <Tooltip content={tip} side="top">
      <span>
        {maskBalance(`${formatAmount(amount, decimals)} ${balance.displayName}`, maskBalances)}
      </span>
    </Tooltip>
  );
}

function AvailableAmountCell(props: BalanceAmountCellProps) {
  return props.balance.token === SPOT_USDC_TOKEN_INDEX ? (
    <UsdcAvailableCell {...props} />
  ) : (
    <BalanceAmountCell {...props} />
  );
}

function BalanceAmountCell({ amount, balance, decimals, maskBalances }: BalanceAmountCellProps) {
  return decimals === null ? (
    <span className="text-muted-foreground">{MISSING_ACCOUNT_ACTIVITY_VALUE}</span>
  ) : (
    maskBalance(`${formatAmount(amount, decimals)} ${balance.displayName}`, maskBalances)
  );
}

function BorrowStateFailure({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <Alert variant="destructive" data-testid="repay-state-error" className="m-2 w-auto">
      <AlertTitle>
        <Trans>Borrow state unavailable</Trans>
      </AlertTitle>
      <AlertDescription>
        <Trans>Repay is disabled until the current debt can be verified.</Trans>
        <Button type="button" variant="outline" size="small" onClick={onRetry}>
          <Trans>Retry</Trans>
        </Button>
      </AlertDescription>
    </Alert>
  );
}

interface SpotBalanceRow {
  readonly kind: "spot";
  readonly balance: SpotBalance;
  readonly usdcValue: BigNumber | null;
  readonly pnl: BigNumber | null;
  readonly shareSnapshot: SpotShareSnapshot | null;
  readonly contract: PortfolioAssetContract;
}

type BalanceRow = SpotBalanceRow | PerpUsdcBalanceRow;

/**
 * Contract 列展示的 tokenId：对齐官方，USDC（native）与 meta 未收录（unknown）都留空，
 * 只有 token 身份才出缩写 + explorer + 复制。
 */
function contractTokenId(row: BalanceRow): string | null {
  if (row.kind === "perp" || row.contract.kind !== "token") return null;
  return row.contract.tokenId;
}

/** 只属 spot 行的列（写入口 / PNL）：perp 行给空格。 */
function spotOnly(
  render: (row: SpotBalanceRow) => ReactNode,
): (row: BalanceRow, rowIndex: number) => ReactNode {
  return function renderSpotOnlyCell(row) {
    return row.kind === "perp" ? null : render(row);
  };
}

/**
 * 本账户余额表的新鲜度外框（ADR-0324）：与 spot 余额 feed 同一份共享订阅，只读 `freshness`。
 * 第三方地址视角（readOnly）不走本账户 WS，不套（也不能为陌生地址开订阅占 10 个 unique user 名额）。
 */
function OwnBalancesFreshnessFrame({
  address,
  children,
}: {
  readonly address: Address;
  readonly children: ReactNode;
}) {
  const { t } = useLingui();
  const { freshness: accountFreshness } = useSpotBalanceList(address, ACTIVE_MARKET_DATA_DEMAND);
  // 估值读全市场 `spotAssetCtxs`：数量与估值任一路断流都算整表不新鲜，取最差态。
  const freshness = worstFreshness(accountFreshness, useSpotAssetCtxsFreshness());
  return (
    <FreshnessFrame
      freshness={freshness}
      notice={{
        stale: t`Balances are delayed.`,
        lost: t`Live balance updates lost. Showing the last known values.`,
      }}
    >
      {children}
    </FreshnessFrame>
  );
}

export function BalancesView({
  hideSmall,
  perpUsdcBalance = null,
  readOnly = false,
  address,
  spotData,
  ordering,
  onOrderingChange,
  repayData,
  transferData,
  sendData,
}: BalancesViewProps) {
  const [sharing, setSharing] = useState<SpotShareSnapshot | null>(null);
  const maskBalances = useMaskBalances();
  // 取数由父组件（AccountActivityView）注入以便与 tab 上的余额计数共用同一份（SIGLA-30）；
  // 估值价用 markPx（SIGLA-64）。
  const { balances, getMarkPx, tokens, pnlBlank } = spotData;
  const shareSnapshots = spotShareSnapshotsOf({ balances, markPxFor: getMarkPx, tokens });

  const visibleSpotBalances = selectVisibleSpotBalances({ balances, getMarkPx }, hideSmall);
  // Contract 列身份（内核读模型，与 `visibleSpotBalances` 逐项对齐）。
  const contracts = resolvePortfolioAssetContracts(
    visibleSpotBalances.map((b) => b.token),
    (token) => tokens.tokenFor(token)?.tokenId,
  );
  const spotRows = visibleSpotBalances.map((b, index): SpotBalanceRow => {
    const markPx = getMarkPx(b);
    const usdcValue = markPx
      ? b.total.multipliedBy(new BigNumber(markPx))
      : b.coin === "USDC"
        ? b.total
        : null;
    return {
      kind: "spot",
      balance: b,
      usdcValue,
      pnl: usdcValue ? b.pnl(usdcValue, pnlBlank) : null,
      shareSnapshot: shareSnapshots.get(b) ?? null,
      contract: contracts[index] ?? { kind: "unknown" },
    };
  });
  const projectedRows: BalanceRow[] = [
    ...(perpUsdcBalance === null
      ? []
      : [{ kind: "perp" as const, ...perpUsdcBalance, usdcValue: perpUsdcBalance.total }]),
    ...spotRows,
  ];
  // 默认行序（USDC Value 降序、无估值置后）已收进表默认排序，与用户点出的排序走同一条路径。
  const sortedRows = sortAccountActivityRows(projectedRows, ordering.direction, (row) => {
    switch (ordering.column) {
      case "asset":
        return row.kind === "perp" ? PERP_USDC_LABEL : row.balance.displayName;
      case "totalBalance":
        return row.kind === "perp" ? row.total : row.balance.total;
      case "availableBalance":
        return row.kind === "perp" ? row.available : row.balance.available;
      case "usdcValue":
        return row.usdcValue;
      case "pnl":
        return row.kind === "perp" ? null : row.pnl;
      case "contract":
        return contractTokenId(row);
      default:
        return null;
    }
  });
  // USDC 行（perp + spot）钉首，与排序列/方向无关（官方同）。
  const rows = pinUsdcRowsFirst(sortedRows);
  // 写入口列：只读视角整列不出（不是渲染成禁用态——第三方地址上没有「你能不能」的问题）。
  // 官方序：Send 在 Transfer 之前；列头叫 `Transfer`，单元格按钮文案才是 `Transfer to/from EVM`。
  const actionColumns: AccountActivityColumn<BalanceRow>[] = [
    {
      id: "send",
      header: <Trans context="token-send-action">Send</Trans>,
      cell: spotOnly((row) => (
        <SendBalanceControl
          balance={row.balance}
          metadata={tokens.tokenFor(row.balance.token) ?? null}
          sendData={sendData}
        />
      )),
    },
    {
      id: "transfer",
      header: <Trans>Transfer</Trans>,
      cell: spotOnly((row) => (
        <TransferBalanceControl
          balance={row.balance}
          metadata={tokens.tokenFor(row.balance.token) ?? null}
          transferData={transferData}
        />
      )),
    },
    {
      id: "repay",
      header: <Trans>Repay</Trans>,
      cell: spotOnly((row) => (
        <RepayBalanceControl
          balance={row.balance}
          decimals={tokens.weiDecimalsFor(row.balance.token) ?? null}
          repayData={repayData}
        />
      )),
    },
  ];
  const columns: AccountActivityColumn<BalanceRow>[] = [
    {
      id: "asset",
      ...sortableTableHeader(<Trans>Asset</Trans>, "asset", ordering, onOrderingChange),
      cell: (row) => {
        if (row.kind === "perp") return PERP_USDC_LABEL;
        const { balance } = row;
        return !readOnly && tokens.hasUsdcMarket(balance.token) ? (
          <FlatButton
            variant="ghost"
            size="small"
            className="hover:text-primary h-auto p-0 hover:bg-transparent"
            // 按 token index 关联的市场身份导航（L1 名 pair 会被同名显示名劫持，如字面 BTC → UNIT）。
            onClick={() => {
              const market = tokens.usdcMarketFor(balance.token);
              if (market) selectSpotMarket(market.wsCoin);
            }}
          >
            {balance.displayName}
          </FlatButton>
        ) : (
          balance.displayName
        );
      },
    },
    {
      id: "totalBalance",
      ...sortableTableHeader(
        <Trans>Total Balance</Trans>,
        "totalBalance",
        ordering,
        onOrderingChange,
      ),
      cell: (row) =>
        row.kind === "perp" ? (
          maskBalance(perpUsdcAmount(row.total), maskBalances)
        ) : (
          <BalanceAmountCell
            amount={row.balance.total}
            balance={row.balance}
            decimals={tokens.weiDecimalsFor(row.balance.token) ?? null}
            maskBalances={maskBalances}
          />
        ),
    },
    {
      id: "availableBalance",
      ...sortableTableHeader(
        <Trans>Available Balance</Trans>,
        "availableBalance",
        ordering,
        onOrderingChange,
      ),
      cell: (row) =>
        row.kind === "perp" ? (
          maskBalance(perpUsdcAmount(row.available), maskBalances)
        ) : (
          <AvailableAmountCell
            amount={row.balance.available}
            balance={row.balance}
            decimals={tokens.weiDecimalsFor(row.balance.token) ?? null}
            maskBalances={maskBalances}
          />
        ),
    },
    {
      id: "usdcValue",
      ...sortableTableHeader(<Trans>USDC Value</Trans>, "usdcValue", ordering, onOrderingChange),
      cell: (row) =>
        row.kind === "perp" ? (
          maskBalance(`$${formatOfficialQuote(row.usdcValue)}`, maskBalances)
        ) : row.usdcValue ? (
          maskBalance(formatUsdc(row.usdcValue), maskBalances)
        ) : (
          <span className="text-muted-foreground">{MISSING_ACCOUNT_ACTIVITY_VALUE}</span>
        ),
    },
    {
      id: "pnl",
      ...sortableTableHeader(<PnlRoeHeaderTip />, "pnl", ordering, onOrderingChange),
      cell: spotOnly(({ balance, usdcValue, shareSnapshot }) =>
        balance.hasMeaningfulPnl ? (
          <PnlCell
            pnl={usdcValue ? balance.pnl(usdcValue, pnlBlank) : null}
            roe={usdcValue ? balance.roe(usdcValue, pnlBlank) : null}
            shareSnapshot={shareSnapshot}
            onShare={readOnly ? undefined : setSharing}
          />
        ) : null,
      ),
    },
    ...(readOnly ? [] : actionColumns),
    {
      id: "contract",
      ...sortableTableHeader(<Trans>Contract</Trans>, "contract", ordering, onOrderingChange),
      cell: (row) => {
        const tokenId = contractTokenId(row);
        return tokenId ? <ContractCell contract={tokenId} /> : null;
      },
    },
  ];
  // 空态在表头下（官方：空表照出表头），未连钱包同理。文案直接读过滤门槛，与「Hide Small Balances」
  // 口径不会漂移。
  const smallBalanceThreshold = SMALL_BALANCE_THRESHOLD.toString();
  const emptyState = !address ? (
    <AccountActivityEmptyRows testId="balances-disconnected">
      <Trans>Log in to view balances</Trans>
    </AccountActivityEmptyRows>
  ) : (
    <AccountActivityEmptyRows testId="balances-empty">
      {hideSmall ? (
        <Trans>No balances above ${smallBalanceThreshold}</Trans>
      ) : (
        <Trans>No balances yet</Trans>
      )}
    </AccountActivityEmptyRows>
  );

  const body = (
    <div className="flex h-full flex-col">
      {address && (repayData?.accountState.isError || repayData?.actions.refreshBlocked) ? (
        <BorrowStateFailure
          onRetry={() => {
            // 还款受理后写后回读失败：只有重取权威状态成功才放开下一笔（ADR-0311 §6 `retryRefresh`）。
            if (repayData.actions.refreshBlocked) void repayData.actions.retryRefresh();
            else void repayData.accountState.refetch();
          }}
        />
      ) : null}
      <AccountActivityTable
        data={address ? [...rows] : []}
        columns={columns}
        getRowKey={(row) => (row.kind === "perp" ? "perps-usdc" : row.balance.token)}
        emptyState={emptyState}
        // overflow-x-visible：中和 uikit Table 默认 overflow-x-auto，让 sticky 表头冒泡到外层滚动容器固定。
        containerClassName="overflow-x-visible"
        headerRowClassName="bg-card"
        // 只读视角无 Send / Transfer / Repay 三列，按自身列算的最小宽度（vault 详情 1136px 容器
        // 不横滚，SIGLA-1308）；交易页（带写入口列）维持 1150 不变。
        className={readOnly ? "min-w-[850px]" : "min-w-[1150px]"}
      />
      <PerformanceShareDialog
        snapshot={sharing}
        onOpenChange={(open) => {
          if (!open) setSharing(null);
        }}
      />
    </div>
  );
  return !readOnly && address ? (
    <OwnBalancesFreshnessFrame address={address}>{body}</OwnBalancesFreshnessFrame>
  ) : (
    body
  );
}
