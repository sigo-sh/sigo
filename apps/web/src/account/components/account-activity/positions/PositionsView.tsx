/**
 * PositionsView — 持仓表(新栈)。列/交互对齐设计稿 Hyperliquid-Terminal，表格用 @sigla/uikit Table。
 *
 * 数值口径见 CONTEXT「持仓行数值口径」：
 * - Position Value / PnL / ROE：经 MarginService 用实时 mark price 重算（逐 tick 平滑）
 * - Liq / Margin(marginUsed) / Funding(cumFunding)：采信 HL 权威快照
 *
 * mark 订阅（ADR-0015 行级直订）：mark 依赖的三个单元格（Mark Price / Position Value /
 * PNL）抽成组件、各自 `useMarkPrice(coin)` 订自己 coin——单 coin mark 变化只渲该行
 * 这几个 cell，父表零 mark 订阅（uikit Table 的 render 函数不能调 hook，组件化即解法）。
 * 平仓「跳过确认」用点击时命令式读快照；弹窗实时 mid 由 `MarketCloseFlow` 子组件订阅。
 *
 * 动作按钮：Limit/Market/Trailing/Reverse 平仓已接写路径（reduceOnly / 2×size 反向 /
 * HL 原生 trailingStop，复用 submitOrder，testnet QA 待跑）；顺序对齐官方。
 * 顶部 Close All 列头入口由调用方（OwnPositionsTab）注入并持有确认弹窗。
 *
 * 数据由共享表注入（持仓已按 Side / Market 筛选投影好，表格 / tab 计数 / Close All 同一份）。
 * `ReadOnlyPositionsView` 是第三方地址视角：同列同格式，去掉杠杆编辑 / 切币 / 分享 / 调保证金 /
 * TP/SL / 平仓等全部写入口。两种视角的数值列都可排序（官方：缺省 Position Value 降序，点列头升 ↔ 降），
 * 交互视角的 Close All / TP/SL 列不可排。
 */
import { createContext, use, useState, type JSX, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ExternalLink, Pencil } from "lucide-react";

import {
  useMarketMid,
  useMarkPrice,
  useMarkPriceFreshness,
  usePerpsBbo,
  usePerpsOpenPositions,
  useReadMarkSnapshot,
  type AccountSummary,
  type Position,
  type PositionActionTarget,
  type PositionMarginView,
  type PositionTpslMode,
  type PositionTpslSummary,
  type VisiblePosition,
} from "@sigla/perps";
import {
  getPositionTpslSummary,
  pnlCellDisplay,
  positionFundingCells,
  positionMarginView,
  positionShareSnapshotOf,
  selectPerpMarket,
} from "@sigla/perps/shell";
import {
  useMarginAdjustMaxAddable,
  usePerpCollateralSymbol,
  type AccountActivitySortColumns,
} from "@sigla/portfolio";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatOfficialQuote,
  IDLE_MARKET_DATA_DEMAND,
  worstFreshness,
  type FeedFreshness,
} from "@sigla/shared-kernel";
import { BALANCE_MASK } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit/lib/utils";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { AskBotButton } from "@/platform/bot/AskBotButton";
import { FreshnessMark } from "@/platform/realtime/FreshnessMark";
import { tradeLink } from "@/platform/routing/appEntry";

import { useMaskBalances } from "../../../balance-privacy/useMaskBalances";
import type { AccountActivityData } from "../accountActivityData";
import type { AccountActivityTableSorting } from "../accountActivitySorting";
import {
  AccountActivityDottedLink,
  AccountActivityHeaderTip,
  PnlRoeHeaderTip,
  type AccountActivityColumn,
  type AccountActivityColumnHeader,
} from "../AccountActivityTable";
import { sortableTableHeader } from "../buildSortableTableHeader";
import { LeverageDialog } from "../leverage/LeverageDialog";
import type { AccountTableRead } from "../panel/AccountActivityReadNotice";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "../panel/accountActivityTableFormatting";
import { PerformanceShareDialog, type PerformanceShareSnapshot } from "../performanceShare";
import { LimitCloseDialog } from "./close/LimitCloseDialog";
import { MarketCloseDialog } from "./close/MarketCloseDialog";
import { ReverseDialog } from "./close/ReverseDialog";
import { TrailingStopCloseDialog } from "./close/TrailingStopCloseDialog";
import { PositionCoinButton } from "./coin-navigation/PositionCoinButton";
import { MarginAdjustDialog } from "./margin/MarginAdjustDialog";
import { PositionsTable, type PositionsTableRow } from "./PositionsTable";
import { sortPositionRows } from "./sortPositionRows";
import { PositionTpslCell } from "./tpsl/PositionTpslCell";
import { FixedPositionTpslFlow, PositionTpslFlow } from "./tpsl/PositionTpslFlows";
import { usePositionActions } from "./usePositionActions";

/** 强平价缺席（HL 无强平价 / 多腿合并行）：官方同文 `N/A`，不与「未加载」的 `--` 混。 */
const NOT_AVAILABLE = "N/A";

/** 持仓表行视图模型（mark 不在 VM 里——由各 mark 单元格组件行级直订）。 */
interface PositionRowVM extends PositionsTableRow {
  /** 行内写入口；只读视角为 undefined，各单元格据此不渲染按钮。 */
  readonly actions?: PositionRowActions;
}

interface PositionRowActions {
  /** 行内「Market」市价平仓动作（skip 则一键全平，否则开弹窗）。 */
  readonly onMarketClose: () => void;
  /** 行内「Limit」限价平仓动作（开弹窗）。 */
  readonly onLimitClose: () => void;
  /** 行内「Trailing」追踪止损平仓动作（开弹窗，恒确认）。 */
  readonly onTrailingClose: () => void;
  /** 行内「Reverse」反向动作（skip 则直接反向，否则开弹窗）。 */
  readonly onReverse: () => void;
  /** 行内 Margin 铅笔「逐仓调整保证金」动作（读 mark 快照后开弹窗）。 */
  readonly onAdjustMargin: () => void;
  /** 行内 PNL 单元格「分享战绩」动作（读 mark 快照后就地构造卡面快照并开弹窗）。 */
  readonly onShare: () => void;
  /** 行内 Market 格「切到本行市场」动作（perps 唯一 active-market 写入口）。 */
  readonly onSelectMarket: () => void;
  /** 行内 TP/SL 当前摘要。 */
  readonly tpslSummary: PositionTpslSummary;
  /** 行内 TP/SL 设置动作。 */
  readonly onSetTpsl: (defaultMode: PositionTpslMode) => void;
  /** 行内 fixed-size TP/SL 管理动作。 */
  readonly onManageFixedTpsl: () => void;
}

/** 交互视角的行：写入口恒在。 */
type InteractivePositionRowVM = PositionRowVM & { readonly actions: PositionRowActions };

/** 可排序的持仓列。 */
type PositionSortColumn = AccountActivitySortColumns["positions"][number];

/** 可排序列头工厂（两种视角共用）。 */
type PositionHeader = (label: ReactNode, column: PositionSortColumn) => AccountActivityColumnHeader;

/** 行内 Limit / Market / Trailing / Reverse：稿是纯文字钮（muted · 400 · hover 变 primary · 无底），字号字重走 `FlatButton`。 */
const CLOSE_ACTION_CLASS =
  "text-muted-foreground hover:text-primary h-auto px-0 py-0 hover:bg-transparent";

/**
 * 逐 DEX 持仓新鲜度（ADR-0324）：`PositionsView` 从 headless 读一次，行内单元格按 `market.perpDex` 查。
 * 缺省恒 `fresh`（只读视角的第三方地址不走本账户 WS，无陈旧概念）。
 */
const PositionDexFreshnessContext = createContext<(perpDex: string | null) => FeedFreshness>(
  () => "fresh",
);

/** 行的持仓新鲜度（所属 DEX 切片）；`withMark` 时与该 coin 标记价取最差态——PnL / Value 由 mark × 持仓算，任一冻结都不可信。 */
function useRowFreshness(row: PositionRowVM, withMark: boolean): FeedFreshness {
  const dexFreshness = use(PositionDexFreshnessContext)(row.market.perpDex);
  const markFreshness = useMarkPriceFreshness(withMark ? row.position.coin : undefined);
  return worstFreshness(dexFreshness, markFreshness);
}

/** mark 依赖单元格共享取数：行级订阅自己 coin 的 markPx，并算保证金视图。 */
function usePositionRowMark(row: PositionRowVM): {
  markPx: string | undefined;
  view: PositionMarginView | undefined;
} {
  const markPx = useMarkPrice(row.position.coin, ACTIVE_MARKET_DATA_DEMAND);
  const view = positionMarginView({
    position: row.position,
    market: row.market,
    account: row.account,
    markPrice: markPx,
  });
  return { markPx, view };
}

/** Mark 自身为参考价（权威单值展示门，SIGLA-1306：不借道 mid，不丢有效位）。 */
function MarkPriceCell({ row }: { row: PositionRowVM }): JSX.Element {
  const markPx = useMarkPrice(row.position.coin, ACTIVE_MARKET_DATA_DEMAND);
  const freshness = useMarkPriceFreshness(row.position.coin);
  return (
    <div>
      <FreshnessMark freshness={markPx ? freshness : "fresh"}>
        {markPx
          ? row.market.formatOfficialPriceFormattedForDisplay(markPx, markPx)
          : MISSING_ACCOUNT_ACTIVITY_VALUE}
      </FreshnessMark>
    </div>
  );
}

/** Entry / Liq 各自以自身为参考价（同上），首帧与稳态逐字一致——不依赖 mid 是否到达。 */
function PositionPriceCell({
  row,
  kind,
  emptyLabel = MISSING_ACCOUNT_ACTIVITY_VALUE,
}: {
  readonly row: PositionRowVM;
  readonly kind: "entry" | "liquidation";
  readonly emptyLabel?: string;
}): JSX.Element {
  const price = kind === "entry" ? row.position.entryPrice : row.position.liquidationPrice;
  // 强平价来自 HL 快照、随持仓切片冻结，陈旧时是风险信号；开仓均价不随时间变，不标。
  const freshness = useRowFreshness(row, false);
  const content = price
    ? row.market.formatOfficialPriceFormattedForDisplay(price, price)
    : emptyLabel;
  return (
    <div className={cn(kind === "liquidation" && "text-foreground")}>
      {kind === "liquidation" && price ? (
        <FreshnessMark freshness={freshness}>{content}</FreshnessMark>
      ) : (
        content
      )}
    </div>
  );
}

function PositionValueCell({ row }: { row: PositionRowVM }): JSX.Element {
  const { view } = usePositionRowMark(row);
  const maskBalances = useMaskBalances();
  // 单位 = 该 DEX 抵押币符号（官方 `positionValue` + collateral 符号，查不到留空；主 DEX 即 USDC）。
  const collateralSymbol = usePerpCollateralSymbol(row.market, ACTIVE_MARKET_DATA_DEMAND);
  const freshness = useRowFreshness(row, true);
  return (
    <div>
      <FreshnessMark freshness={view ? freshness : "fresh"}>
        {view ? (
          maskBalances ? (
            <span>{BALANCE_MASK}</span>
          ) : (
            <>
              {formatOfficialQuote(view.notional)}
              {collateralSymbol !== undefined && (
                <span className="text-muted-foreground ml-1">{collateralSymbol}</span>
              )}
            </>
          )
        ) : (
          MISSING_ACCOUNT_ACTIVITY_VALUE
        )}
      </FreshnessMark>
    </div>
  );
}

function PnlCell({ row }: { row: PositionRowVM }): JSX.Element {
  const { t } = useLingui();
  const { view } = usePositionRowMark(row);
  const maskBalances = useMaskBalances();
  const pnl = view ? pnlCellDisplay(view) : undefined;
  const freshness = useRowFreshness(row, true);
  // 隐私模式：值/百分比遮成掩码，并丢掉涨跌色与分享入口（不泄露方向）。
  return (
    <div className={maskBalances ? "" : (pnl?.className ?? "")}>
      <FreshnessMark freshness={pnl ? freshness : "fresh"}>
        {pnl ? (
          maskBalances ? (
            <span>{BALANCE_MASK}</span>
          ) : (
            <span className="inline-flex items-center justify-start gap-1">
              <span>
                {pnl.text}
                <span className="ml-1">{pnl.roeText}</span>
              </span>
              {row.actions && (
                // eslint-disable-next-line no-restricted-syntax -- 12px 裸图标。Button 最小图标档 icon-sm 是 26px，套上会撑破持仓行高；不新造 icon-xs
                <button
                  type="button"
                  data-testid="pos-share"
                  aria-label={t`Share position`}
                  className="text-muted-foreground hover:text-foreground inline-flex shrink-0 cursor-pointer"
                  onClick={row.actions.onShare}
                >
                  <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                </button>
              )}
            </span>
          )
        ) : (
          MISSING_ACCOUNT_ACTIVITY_VALUE
        )}
      </FreshnessMark>
    </div>
  );
}

function MarginCell({ row }: { row: PositionRowVM }): JSX.Element {
  const { t } = useLingui();
  const { position: p } = row;
  const maskBalances = useMaskBalances();
  // 逐仓调整保证金入口：仅 isolated 且有锁定保证金的行给铅笔（cross 账户级共享、无单仓加减语义）
  const onAdjustMargin = row.actions?.onAdjustMargin;
  const adjustable = onAdjustMargin !== undefined && p.isIsolated && !p.marginUsed.isZero();
  const freshness = useRowFreshness(row, false);
  return (
    <div className="flex items-center gap-1">
      <FreshnessMark freshness={p.marginUsed.isZero() ? "fresh" : freshness}>
        <span>
          {p.marginUsed.isZero()
            ? MISSING_ACCOUNT_ACTIVITY_VALUE
            : maskBalances
              ? BALANCE_MASK
              : // 镜像 HL 权威 marginUsed：走官方展示契约（HALF_UP，ADR/SIGLA-224），
                // 默认的 quote floor 会让半位恒偏小一分（官方 $7.80 vs 我们 $7.79）
                `$${formatOfficialQuote(p.marginUsed)}`}
          <span className="text-muted-foreground ml-1">
            {"("}
            {p.isIsolated ? <Trans>Isolated</Trans> : <Trans>Cross</Trans>}
            {")"}
          </span>
        </span>
      </FreshnessMark>
      {adjustable && (
        // 稿：裸图标（muted、hover 前景色、无底色），同 PNL 格的分享入口
        // eslint-disable-next-line no-restricted-syntax -- 12px 裸图标。Button 最小图标档 icon-sm 是 26px，套上会撑破持仓行高；不新造 icon-xs
        <button
          type="button"
          data-testid="pos-margin-adjust"
          aria-label={t`Adjust margin`}
          title={t`Adjust margin`}
          className="text-muted-foreground hover:text-foreground inline-flex shrink-0 cursor-pointer"
          onClick={onAdjustMargin}
        >
          <Pencil className="size-3 shrink-0" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Funding 格：主值 = 开仓以来净资金费；悬停给 all-time / since change 明细（对齐官方 HL）。
 * 明细与主值同一口径（付为负、收无 `+`、零 `-$0.00`，SIGLA-1227），官方 tooltip 的 `$-0.13` 写法不跟，统一 `-$0.13`。
 */
function FundingCell({ position }: { position: Position }): JSX.Element {
  const maskBalances = useMaskBalances();
  const cells = positionFundingCells(position.cumFunding);
  const sinceOpen = cells.sinceOpen;
  const allTime = cells.allTime.text;
  const sinceChange = cells.sinceChange.text;
  // 隐私模式：资金费是金额——主值遮掉、去涨跌色，明细 tooltip 整个不出（不泄露数值与方向）。
  if (maskBalances) return <span>{BALANCE_MASK}</span>;
  return (
    <Tooltip
      side="top"
      delayDuration={0}
      content={
        <span className="flex flex-col" data-testid="pos-funding-breakdown">
          <span>
            <Trans>All-time: {allTime}</Trans>
          </span>
          <span>
            <Trans>Since change: {sinceChange}</Trans>
          </span>
        </span>
      }
    >
      <span className={sinceOpen.className}>{sinceOpen.text}</span>
    </Tooltip>
  );
}

/** 交互视角的 Market 列：切币按钮 + 杠杆编辑入口。Market 格对齐官方只印 coin（SIGLA-992）。 */
const interactiveMarketColumn = (
  header: PositionHeader,
): AccountActivityColumn<InteractivePositionRowVM> => ({
  ...header(<Trans>Market</Trans>, "market"),
  id: "market",
  cardSummary: true,
  cellProps: () => ({ "data-testid": "pos-coin" }),
  cell: ({ position: p, market: m, actions }) => (
    <>
      <div className="flex items-center gap-2">
        <PositionCoinButton
          displayName={m.coin}
          isLong={p.isLong}
          onSelect={actions.onSelectMarket}
        />
        <AskBotButton attachment={{ kind: "position", coin: p.coin }} />
        <LeverageDialog
          market={m}
          trigger={
            <FlatButton
              type="button"
              variant="secondary"
              size="small"
              className="rounded-control h-5 px-1.5"
              data-testid="pos-leverage"
            >
              {p.leverage}
              {"x"}
            </FlatButton>
          }
        />
      </div>
    </>
  ),
});

/**
 * 只读视角的 Market 列：币名可点（官方实测，SIGLA-1309）→ 跳同 locale 的 `/trade/<coin>`，复用交易页
 * 入口唯一的路由 builder（`tradeLink`，不手拼）；杠杆徽标保持不可点（官方虽是 `<a>` 但点击无动作）。
 */
const readOnlyMarketColumn = (
  header: PositionHeader,
  locale: string,
): AccountActivityColumn<PositionRowVM> => ({
  ...header(<Trans>Market</Trans>, "market"),
  id: "market",
  cardSummary: true,
  cellProps: () => ({ "data-testid": "pos-coin" }),
  cell: ({ position: p, market: m }) => (
    <>
      <div className="flex items-center gap-2">
        <Link
          {...tradeLink(locale, p.coin)}
          className={cn(
            "flex items-center gap-2 font-bold hover:underline",
            p.isLong ? "text-long" : "text-short",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "rounded-control h-[18px] w-[3px] shrink-0",
              p.isLong ? "bg-long" : "bg-short",
            )}
          />
          {m.coin}
        </Link>
        <span className="bg-fill-2 rounded-control text-label px-1.5" data-testid="pos-leverage">
          {p.leverage}
          {"x"}
        </span>
      </div>
    </>
  ),
});

/** 两种视角共用的数值列（Size → Funding），列头均可排序；强平价缺席两种视角都印官方 `N/A`。 */
const buildValueColumns = (header: PositionHeader): AccountActivityColumn<PositionRowVM>[] => [
  {
    ...header(<Trans>Size</Trans>, "size"),
    id: "size",
    cardSummary: true,
    cellProps: () => ({ "data-testid": "pos-size" }),
    cell: ({ position: p, market: m }) => (
      <div className={p.isLong ? "text-long" : "text-short"}>
        {m.formatSizeFormatted(p.absSize)}
        <span className="ml-1">{p.coin}</span>
      </div>
    ),
  },
  {
    ...header(<Trans>Position Value</Trans>, "positionValue"),
    id: "positionValue",
    cellProps: () => ({ "data-testid": "pos-value" }),
    cell: (row) => <PositionValueCell row={row} />,
  },
  {
    ...header(<Trans>Entry Price</Trans>, "entryPrice"),
    id: "entryPrice",
    cellProps: () => ({ "data-testid": "pos-entry" }),
    cell: (row) => <PositionPriceCell row={row} kind="entry" />,
  },
  {
    ...header(<Trans>Mark Price</Trans>, "markPrice"),
    id: "markPrice",
    cellProps: () => ({ "data-testid": "pos-mark" }),
    cell: (row) => <MarkPriceCell row={row} />,
  },
  {
    ...header(<PnlRoeHeaderTip />, "pnl"),
    id: "pnl",
    cardSummary: true,
    cellProps: () => ({ "data-testid": "pos-pnl" }),
    cell: (row) => <PnlCell row={row} />,
  },
  {
    ...header(<Trans>Liq. Price</Trans>, "liquidationPrice"),
    id: "liquidationPrice",
    cellProps: () => ({ "data-testid": "pos-liq" }),
    cell: (row) => <PositionPriceCell row={row} kind="liquidation" emptyLabel={NOT_AVAILABLE} />,
  },
  {
    ...header(
      <AccountActivityHeaderTip
        label={<Trans>Margin</Trans>}
        tip={<Trans>For isolated positions, margin includes unrealized pnl.</Trans>}
      />,
      "margin",
    ),
    id: "margin",
    cellProps: () => ({ "data-testid": "pos-margin" }),
    cell: (row) => <MarginCell row={row} />,
  },
  {
    ...header(
      <AccountActivityHeaderTip
        label={<Trans>Funding</Trans>}
        tip={
          <Trans>
            Net funding payments since the position was opened. Hover for all-time and since
            changed.
          </Trans>
        }
      />,
      "funding",
    ),
    id: "funding",
    cellProps: () => ({ "data-testid": "pos-funding" }),
    cell: ({ position: p }) => <FundingCell position={p} />,
  },
];

const buildInteractiveColumns = (
  header: PositionHeader,
  closeAllTitle: ReactNode,
): AccountActivityColumn<InteractivePositionRowVM>[] => [
  interactiveMarketColumn(header),
  ...buildValueColumns(header),
  // 官方末两列：Close All 在 TP/SL 之前（两列都不可排）。
  {
    id: "close",
    header: closeAllTitle,
    // 列头是账户级 Close All：卡片里不能当标签复制到每张单仓卡，标签留空、批量动作走工具条。
    mobileHeader: "",
    cellProps: () => ({ "data-testid": "pos-close" }),
    cell: (row) => (
      <div className="flex items-center gap-2.5">
        <FlatButton
          variant="ghost"
          size="small"
          className={CLOSE_ACTION_CLASS}
          data-testid="pos-close-limit"
          onClick={row.actions.onLimitClose}
        >
          <Trans context="order-type">Limit</Trans>
        </FlatButton>
        <FlatButton
          variant="ghost"
          size="small"
          className={CLOSE_ACTION_CLASS}
          data-testid="pos-close-market"
          onClick={row.actions.onMarketClose}
        >
          <Trans context="order-type">Market</Trans>
        </FlatButton>
        <FlatButton
          variant="ghost"
          size="small"
          className={CLOSE_ACTION_CLASS}
          data-testid="pos-close-trailing"
          onClick={row.actions.onTrailingClose}
        >
          <Trans context="order-type">Trailing</Trans>
        </FlatButton>
        <FlatButton
          variant="ghost"
          size="small"
          className={CLOSE_ACTION_CLASS}
          data-testid="pos-reverse"
          onClick={row.actions.onReverse}
        >
          <Trans>Reverse</Trans>
        </FlatButton>
      </div>
    ),
  },
  {
    id: "tpsl",
    header: <Trans>TP/SL</Trans>,
    cellProps: () => ({ "data-testid": "pos-tpsl" }),
    cell: (row) => (
      <PositionTpslCell
        summary={row.actions.tpslSummary}
        onSetTpsl={row.actions.onSetTpsl}
        onManageFixedTpsl={row.actions.onManageFixedTpsl}
      />
    ),
  },
];

/**
 * 平仓弹窗宿主：实时 mid 的订阅收在这里——弹窗未打开（closing=null）时不订阅，
 * 打开时 mid 推送也只渲本组件，不渲父表。
 *
 * HIP-3（builder-deployed DEX）持仓传 `market.perpDex` 给 `useMarketMid`：主 DEX 的
 * `allMids` 推送结构性不含这些币种，需单独一条 `allMids(dex)` 订阅（SIGLA-1224）。
 */
function MarketCloseFlow({
  closing,
  onOpenChange,
}: {
  readonly closing: PositionActionTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const mid = useMarketMid(
    closing?.position.coin,
    ACTIVE_MARKET_DATA_DEMAND,
    closing?.market.perpDex,
  );
  return (
    <MarketCloseDialog
      position={closing?.position ?? null}
      market={closing?.market ?? null}
      mid={mid}
      onOpenChange={onOpenChange}
    />
  );
}

/** 限价平仓宿主：订阅该仓盘口 mid（allMids，HIP-3 走该 dex 专属订阅）供 Mid 快捷（限价由用户输入，提交不依赖 mid）。 */
function LimitCloseFlow({
  closing,
  onOpenChange,
}: {
  readonly closing: PositionActionTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const mid = useMarketMid(
    closing?.position.coin,
    ACTIVE_MARKET_DATA_DEMAND,
    closing?.market.perpDex,
  );
  const coin = closing?.position.coin;
  const bbo = usePerpsBbo(coin ? [coin] : [])[coin ?? ""];
  return (
    <LimitCloseDialog
      position={closing?.position ?? null}
      market={closing?.market ?? null}
      mid={mid}
      bbo={bbo}
      onOpenChange={onOpenChange}
    />
  );
}

/** 追踪止损宿主：订阅该仓 mark 供只读头与最小名义额判据（提交本身不依赖 mark）。 */
function TrailingCloseFlow({
  closing,
  onOpenChange,
}: {
  readonly closing: PositionActionTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const markPx = useMarkPrice(closing?.position.coin, ACTIVE_MARKET_DATA_DEMAND);
  return (
    <TrailingStopCloseDialog
      position={closing?.position ?? null}
      market={closing?.market ?? null}
      markPx={markPx}
      onOpenChange={onOpenChange}
    />
  );
}

/** 激活态 Reverse 绑定：订本 coin 的盘口 mid（allMids，HIP-3 走该 dex 专属订阅）作反手市价参考。 */
function ActiveReverseFlow({
  reversing,
  onOpenChange,
}: {
  readonly reversing: PositionActionTarget;
  readonly onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const mid = useMarketMid(
    reversing.position.coin,
    ACTIVE_MARKET_DATA_DEMAND,
    reversing.market.perpDex,
  );
  return (
    <ReverseDialog
      position={reversing.position}
      market={reversing.market}
      mid={mid}
      onOpenChange={onOpenChange}
    />
  );
}

interface PositionsTableData {
  /**
   * 已投影的可见持仓（全部 DEX；Side / Market 筛选在共享表做，与 tab 计数 / Close All 同一份）。
   * 每行自带所属 DEX 账户切片，mark 单元格按它算保证金视图。
   */
  readonly positions: ReadonlyArray<VisiblePosition>;
  readonly read: AccountTableRead;
  /** 有仓位但全被 Side / Market 筛掉时的空态（宿主判定，含清除入口）；缺省 = 无仓位空态。 */
  readonly filteredEmpty?: ReactNode;
}

interface ReadOnlyPositionsViewProps extends PositionsTableData, PositionsSortingProps {
  /** 账户本来就没有持仓时的空态文案覆盖（区别于上面的 filteredEmpty）；缺省官方交易页文案。 */
  readonly emptyText?: ReactNode;
}

interface PositionsSortingProps {
  /** 表头排序：有效排序（偏好 ?? 表默认 Position Value 降序）+ 点列头回调（升 ↔ 降由宿主算）。 */
  readonly sorting: AccountActivityTableSorting;
}

const positionHeader =
  ({ ordering, onOrderingChange }: AccountActivityTableSorting): PositionHeader =>
  (label, column) =>
    sortableTableHeader(label, column, ordering, onOrderingChange);

/** 第三方地址视角的持仓表：列与格式同交互视角，列头可排序，无任何写入口。 */
export function ReadOnlyPositionsView({
  positions,
  read,
  filteredEmpty,
  emptyText,
  sorting,
}: ReadOnlyPositionsViewProps): JSX.Element {
  const readMark = useReadMarkSnapshot();
  const { locale } = useParams({ from: "/$locale" });
  const header = positionHeader(sorting);
  const rows = sortPositionRows<PositionRowVM>(positions, sorting.ordering, readMark);
  return (
    <div className="flex h-full flex-col" data-testid="positions-view">
      <PositionsTable
        rows={rows}
        columns={[readOnlyMarketColumn(header, locale), ...buildValueColumns(header)]}
        read={read}
        filteredEmpty={filteredEmpty}
        emptyText={emptyText}
        // 少 Close All / TP·SL 两列，按自身列算的最小宽度（SIGLA-1308）。
        tableClassName="min-w-[920px]"
      />
    </div>
  );
}

interface PositionsViewProps extends PositionsTableData, PositionsSortingProps {
  /** 主 DEX 账户摘要；本视图只取 `address`（逐仓加保证金上限改走 `useMarginAdjustMaxAddable`，SIGLA-1311）。 */
  readonly summary: AccountSummary | undefined;
  /**
   * perps 挂单原始实体（TP/SL 摘要与编辑弹窗要读）；`isReady` = 已有首帧，TP/SL 弹窗据此判断
   * 「现有保护单」是否可信。
   */
  readonly perpOrders: AccountActivityData["perpOrders"];
  /** 打开批量平仓弹窗；入口由 Close All 列头唯一承载。 */
  readonly onCloseAll: () => void;
}

export function PositionsView({
  positions,
  summary,
  read,
  filteredEmpty,
  perpOrders,
  onCloseAll,
  sorting,
}: PositionsViewProps): JSX.Element {
  const { orders, isReady: ordersReady } = perpOrders;
  // 与持仓表同一份共享 feed（refcount，不多开订阅）：只取逐 DEX 新鲜度，行内单元格按 DEX 查。
  const { freshnessOfDex } = usePerpsOpenPositions(summary?.address, ACTIVE_MARKET_DATA_DEMAND);
  // 行内动作（市价/限价/反向/调保证金/TP·SL）编排：skip 决策、mark 快照、mutation 接线全收此 hook。
  const actions = usePositionActions(orders);

  // 分享卡（ADR-0099）：**读路径**，不进 usePositionActions——那条编排每次 dispatch 都过交易写意图
  // 闸（guard），而晒战绩不需要开启交易。快照在点击那一刻就地构造后即冻结，弹窗零订阅。
  const [sharing, setSharing] = useState<PerformanceShareSnapshot | null>(null);
  // 读函数由 hook 在顶层取一次；调用发生在 onShare 事件里，不订阅、不触发重渲。
  const readMarkSnapshot = useReadMarkSnapshot();

  const rows: InteractivePositionRowVM[] = positions.map(({ position: p, market: m, account }) => {
    const target: PositionActionTarget = { position: p, market: m };
    const row: InteractivePositionRowVM = {
      position: p,
      market: m,
      account,
      actions: {
        onMarketClose: () => actions.dispatch("market", target),
        onLimitClose: () => actions.dispatch("limit", target),
        onTrailingClose: () => actions.dispatch("trailing", target),
        onReverse: () => actions.dispatch("reverse", target),
        onAdjustMargin: () => actions.dispatch("adjust", target),
        onShare: () => {
          // 点击这一刻读 mark 快照 → 就地坍缩成卡面快照 → 以 prop 传进弹窗（此后不再更新）。
          setSharing({
            kind: "perp",
            ...positionShareSnapshotOf({
              position: p,
              market: m,
              account,
              markPrice: readMarkSnapshot(p.coin),
            }),
          });
        },
        onSelectMarket: () => selectPerpMarket(p.coin),
        tpslSummary: getPositionTpslSummary(orders, p.coin, m),
        onSetTpsl: (defaultMode) =>
          actions.dispatch("tpsl", target, { tpslDefaultMode: defaultMode }),
        onManageFixedTpsl: () => actions.dispatch("fixedTpsl", target),
      },
    };
    return row;
  });
  const sortedRows = sortPositionRows(rows, sorting.ordering, readMarkSnapshot);

  const { active } = actions;
  // 逐仓加保证金上限按账户 abstraction × 该市场所属 dex 抵押币分支裁决（SIGLA-1311），
  // 不再恒取主 DEX `summary.availableToTrade`——弹窗未开时两条读都降级 idle，不常驻订阅。
  const adjustMarket = active?.kind === "adjust" ? active.target.market : undefined;
  const { maxAddable, collateralSymbol } = useMarginAdjustMaxAddable(
    summary?.address,
    adjustMarket,
    active?.kind === "adjust" ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND,
  );
  // 无持仓时表头照出（官方），Close All 置灰不可点。
  const closeAllTitle = (
    <AccountActivityDottedLink
      data-testid="positions-close-all"
      disabled={rows.length === 0}
      onClick={onCloseAll}
    >
      <Trans>Close All</Trans>
    </AccountActivityDottedLink>
  );

  return (
    <PositionDexFreshnessContext.Provider value={freshnessOfDex}>
      <div className="flex h-full flex-col" data-testid="positions-view">
        <PositionsTable
          rows={sortedRows}
          columns={buildInteractiveColumns(positionHeader(sorting), closeAllTitle)}
          cardToolbarActions={closeAllTitle}
          read={read}
          filteredEmpty={filteredEmpty}
        />

        <MarketCloseFlow
          closing={active?.kind === "market" ? active.target : null}
          onOpenChange={(open) => {
            if (!open) actions.dismiss();
          }}
        />

        <LimitCloseFlow
          closing={active?.kind === "limit" ? active.target : null}
          onOpenChange={(open) => {
            if (!open) actions.dismiss();
          }}
        />

        <TrailingCloseFlow
          closing={active?.kind === "trailing" ? active.target : null}
          onOpenChange={(open) => {
            if (!open) actions.dismiss();
          }}
        />

        {active?.kind === "reverse" && (
          <ActiveReverseFlow
            reversing={active.target}
            onOpenChange={(open) => {
              if (!open) actions.dismiss();
            }}
          />
        )}

        <MarginAdjustDialog
          target={active?.kind === "adjust" ? active.target : null}
          markPx={active?.kind === "adjust" ? active.markPx || undefined : undefined}
          maxAddable={maxAddable}
          collateralSymbol={collateralSymbol}
          onOpenChange={(open) => {
            if (!open) actions.dismiss();
          }}
        />

        <PerformanceShareDialog
          snapshot={sharing}
          onOpenChange={(open) => {
            if (!open) setSharing(null);
          }}
        />

        <PositionTpslFlow
          editing={active?.kind === "tpsl" ? active.target : null}
          existingOrders={orders}
          existingOrdersReady={ordersReady}
          defaultMode={active?.kind === "tpsl" ? active.defaultMode : undefined}
          onOpenChange={(open) => {
            if (!open) actions.dismiss();
          }}
        />

        <FixedPositionTpslFlow
          managing={active?.kind === "fixedTpsl" ? active.target : null}
          existingOrders={orders}
          isPending={actions.pending.fixedTpsl}
          pendingOid={actions.pendingFixedTpslOid}
          onAdd={() => {
            if (active?.kind === "fixedTpsl") {
              actions.dispatch("tpsl", active.target, { tpslDefaultMode: "fixed" });
            }
          }}
          onCancelOrder={(oid) => {
            actions.cancelFixedTpsl(oid);
          }}
          onCancelAll={() => {
            actions.cancelAllFixedTpsl();
          }}
          onOpenChange={(open) => {
            if (!open) actions.dismiss();
          }}
        />
      </div>
    </PositionDexFreshnessContext.Provider>
  );
}
