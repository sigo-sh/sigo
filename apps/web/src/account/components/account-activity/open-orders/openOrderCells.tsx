/**
 * Open Orders 合表的逐格契约 + spot / outcome 两类行的取值。每类行给出同一组 12 格内容
 * （不含 `<td>`），单元格外壳与 testid 由 `OpenOrdersView` 按列统一给；perps 行带改单 /
 * 附带 TP/SL 等表级状态，见 `perpOpenOrderCells`。
 *
 * spot / outcome 没有仓位语义：Direction 就是买卖。两者的挂单实体（`SpotOpenOrder` /
 * `OutcomeOpenOrder`）未解码 Reduce Only / Trigger Conditions / 附带 TP/SL，本批不动共享实体，
 * 三格一律印 `--`。撤单动作缺省（`undefined`）= 只读视角：无切市场、无 Cancel。
 */
import type { ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { TradingWriteAction } from "@sigla/account";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { formatOfficialQuote, type Numeric } from "@sigla/shared-kernel";
import type { SpotOpenOrderModifyField } from "@sigla/spot";
import { cn } from "@sigla/uikit/lib/utils";

import { LocalDateTime } from "@/platform/i18n/LocalDateTime";

import { MarketNavigationButton } from "../MarketNavigationButton";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "../panel/accountActivityTableFormatting";
import { EditableCell } from "./EditableCell";
import { OrderTypeCell } from "./OrderTypeCell";
import { WriteActionCancelButton } from "./RowCancelButton";

/** 合表的 12 列（官方列序）；前 8 列的 id 同时是排序键（`sortOpenOrderRows` 同名键）。 */
export type OpenOrderColumnId =
  | "time"
  | "type"
  | "market"
  | "direction"
  | "size"
  | "originalSize"
  | "orderValue"
  | "price"
  | "reduceOnly"
  | "triggerConditions"
  | "tpsl"
  | "cancel";

/** 一行挂单的 12 格内容（不含 `<td>`）；只读视角 `cancel` 为 null（该列不出）。 */
export type OpenOrderCells = Readonly<Record<OpenOrderColumnId, ReactNode>>;

type SpotOpenOrderRow = Extract<AccountOpenOrderRow, { type: "spot" }>;
type OutcomeOpenOrderRow = Extract<AccountOpenOrderRow, { type: "outcomes" }>;
type CancelOrderAction = TradingWriteAction<void, unknown>;

/** 买卖方向着色（Market / Direction 列）。 */
const SIDE_TONE = { buy: "text-long", sell: "text-short" } as const;

/** Time 格（三类行共用）：时间格式只走 `LocalDateTime` 门面（SIGLA-656），带日期。 */
export function orderTimeCell(ms: number): ReactNode {
  return (
    <div className="text-muted-foreground">
      <LocalDateTime ms={ms} />
    </div>
  );
}

/**
 * Type 格（三类行共用）：官方原样直出协议字面量，唯 trailing stop 印短名。Chase 腿额外改印
 * `Chase`（wire `orderType` 恒是 `Limit`，按 cloid 解码判，SIGLA-1316；outcome 无 Chase 腿）。
 */
export const CHASE_ORDER_TYPE_LABEL = "Chase";

export function chaseAwareOrderTypeCell(orderType: string, isChaseLeg: boolean): ReactNode {
  return <div>{isChaseLeg ? CHASE_ORDER_TYPE_LABEL : <OrderTypeCell orderType={orderType} />}</div>;
}

/**
 * Order Value 的「值 + 报价币单位」（三类行同形，单位取各自市场的报价币）。挂单 Order Value 是
 * 只读对账列（订单已在 HL 上，不会被本页再提交一次），走「镜像权威值」门（ADR-0132 决策 1）。
 */
export function quoteValueWithUnit(value: Numeric, unit: ReactNode): ReactNode {
  return (
    <>
      {formatOfficialQuote(value)}
      <span className="text-muted-foreground ml-1">{unit}</span>
    </>
  );
}

/** 不适用的格：`--` 走 muted，与 perps 行的空 TP/SL 同色。 */
function notApplicableCell(): ReactNode {
  return <div className="text-muted-foreground">{MISSING_ACCOUNT_ACTIVITY_VALUE}</div>;
}

/** Trigger Conditions 无触发条件时官方印 `N/A`（Reduce Only / TP/SL 仍 `--`）。 */
function triggerNotApplicableCell(): ReactNode {
  return <div className="text-muted-foreground">{"N/A"}</div>;
}

/** spot / outcome 共有的格：买卖方向、不适用的三格、行内撤单。 */
function buySellOrderCells(
  row: SpotOpenOrderRow | OutcomeOpenOrderRow,
  cancel: CancelOrderAction | undefined,
  cancelBlocked = false,
): Pick<
  OpenOrderCells,
  "time" | "type" | "direction" | "reduceOnly" | "triggerConditions" | "tpsl" | "cancel"
> {
  // outcome 挂单无 Chase 腿（无 outcome runner）；spot 有，`isChaseLeg` 只在 SpotOpenOrder 上发布。
  const isChaseLeg = "isChaseLeg" in row.order && row.order.isChaseLeg;
  return {
    time: orderTimeCell(row.order.timestamp),
    type: chaseAwareOrderTypeCell(row.order.orderType, isChaseLeg),
    direction: (
      <div className={SIDE_TONE[row.side]}>
        {row.side === "buy" ? <Trans>Buy</Trans> : <Trans>Sell</Trans>}
      </div>
    ),
    reduceOnly: notApplicableCell(),
    triggerConditions: triggerNotApplicableCell(),
    tpsl: notApplicableCell(),
    cancel: cancel ? (
      <WriteActionCancelButton action={cancel} extraDisabled={cancelBlocked} />
    ) : null,
  };
}

/** spot 行的行内改单入口（表级单一编辑态按行折好后下传）；只读视角为 undefined。 */
export interface SpotOrderModifyActions {
  /** 本行能否 inline 改单（非 limit / Chase 腿 / tif 不可回传的行不渲染铅笔：不留点不动的假入口）。 */
  readonly editable: boolean;
  /** 本行正在编辑的字段；null = 未进入编辑。 */
  readonly editingField: SpotOpenOrderModifyField | null;
  /** 本行有在途 / 未确认改单（禁用铅笔 + Cancel）。 */
  readonly modifyPending: boolean;
  readonly onEdit: (field: SpotOpenOrderModifyField) => void;
  readonly onSubmitEdit: (field: SpotOpenOrderModifyField, rawInput: string) => void;
  readonly onCancelEdit: () => void;
}

export function spotOpenOrderCells(
  row: SpotOpenOrderRow,
  cancel: CancelOrderAction | undefined,
  modify?: SpotOrderModifyActions,
  /** 点市场名切到该 spot 市场（带撤单入口的行才有）。 */
  onSelectMarket?: (wsCoin: string) => void,
): OpenOrderCells {
  const { order, market } = row;
  const editable = modify?.editable ?? false;
  return {
    ...buySellOrderCells(row, cancel, modify?.modifyPending),
    market: (
      <div>
        {cancel ? (
          <MarketNavigationButton
            displayName={market.displayName}
            tone={row.side === "buy" ? "long" : "short"}
            // displayName 非唯一（撞车）：按 wsCoin 导航，reconciler 再规范成显示名 URL。
            onSelect={() => onSelectMarket?.(market.wsCoin)}
          />
        ) : (
          <span className={cn("font-bold", SIDE_TONE[row.side])}>{market.displayName}</span>
        )}
      </div>
    ),
    // 同 perps 行按 szDecimals 补齐 + 千分位，不印原始 BigNumber 串。
    size: (
      <EditableCell
        value={market.formatSizeFormatted(order.size)}
        editInitial={market.roundSizeToLot(order.size).toFixed()}
        editable={editable}
        editing={modify?.editingField === "size"}
        pending={modify?.modifyPending ?? false}
        testId="order-sz"
        accepts={(raw) => market.acceptsSizeInput(raw)}
        onEdit={() => modify?.onEdit("size")}
        onSubmit={(raw) => modify?.onSubmitEdit("size", raw)}
        onCancel={() => modify?.onCancelEdit()}
      />
    ),
    originalSize: market.formatSizeFormatted(order.originalSize),
    orderValue: quoteValueWithUnit(order.orderValue, market.quoteDisplayName),
    // 官方价格格式（保留尾零，参考价取价格自身）；编辑初值要 canonical 裸串（可被 parse 读回）。
    price: (
      <EditableCell
        value={market.formatOfficialPriceFormattedForDisplay(order.limitPrice, order.limitPrice)}
        editInitial={market.formatOfficialPrice(order.limitPrice)}
        editable={editable}
        editing={modify?.editingField === "price"}
        pending={modify?.modifyPending ?? false}
        testId="order-px"
        accepts={(raw) => market.acceptsPriceInput(raw)}
        onEdit={() => modify?.onEdit("price")}
        onSubmit={(raw) => modify?.onSubmitEdit("price", raw)}
        onCancel={() => modify?.onCancelEdit()}
      />
    ),
  };
}

export function outcomeOpenOrderCells(
  row: OutcomeOpenOrderRow,
  cancel: CancelOrderAction | undefined,
): OpenOrderCells {
  const { order, market } = row;
  return {
    ...buySellOrderCells(row, cancel),
    // 沿用原 outcome 挂单表：无切市场入口，只按买卖着色。
    market: <div className={cn("font-bold", SIDE_TONE[row.side])}>{row.marketLabel}</div>,
    size: market.formatSize(order.size),
    originalSize: market.formatSize(order.originalSize),
    orderValue: quoteValueWithUnit(order.orderValue, market.quoteToken),
    price: market.formatOfficialPriceFormatted(order.limitPrice),
  };
}
