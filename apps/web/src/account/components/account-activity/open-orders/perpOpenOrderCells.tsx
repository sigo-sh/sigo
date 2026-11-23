/**
 * Open Orders 合表的 perps 行逐格取值（还原设计稿 Hyperliquid-Terminal）。
 *
 * - 取数 frontendOpenOrders 富 shape（Type / Trigger 透传），派生（Direction / Order Value）归 Order entity。
 * - Size/Price 的铅笔（改单 modify）接 inline 编辑：点铅笔 → 单元格原地变 uikit Input + Confirm →
 *   `useModifyOrder` 提交 HL `modify`（always_place）。表级单一编辑态，pending 禁用该行。
 *   编辑入口逐格对齐官方（SIGLA-195）：Size 列除整仓 TP/SL（size=0）外都可改；Price 列
 *   触发单只有 Limit 变体可改（Market 变体那格是滑点保护价，官方无入口）。不可编辑的格子
 *   **不渲染任何图标**（不留点不动的假入口）。触发价只能走图表拖线，表内无入口。
 *   Chase 腿（`o.isChaseLeg`）额外整体禁编辑：官方撤腿即终止会话、Open Orders 不提供 Modify
 *   （SIGLA-1316），Type 列也改印 `Chase`（wire `orderType` 恒是 `Limit`，按 cloid 解码判）。
 * - 只读视角（`actions` 缺省）：同列同格式，去掉切市场 / 改单铅笔 / Cancel；TP/SL「View」是只读
 *   弹窗，保留。
 */
import type { ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { Order, PerpMarket } from "@sigla/perps";
import { cn } from "@sigla/uikit/lib/utils";

import { AskBotButton } from "@/platform/bot/AskBotButton";

import { MarketNavigationButton } from "../MarketNavigationButton";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "../panel/accountActivityTableFormatting";
import { AttachedTpslCell } from "./AttachedTpslCell";
import { EditableCell } from "./EditableCell";
import {
  chaseAwareOrderTypeCell,
  orderTimeCell,
  quoteValueWithUnit,
  type OpenOrderCells,
} from "./openOrderCells";
import { OrderPriceCell } from "./OrderPriceCell";
import { RowCancelButton } from "./RowCancelButton";
import { ShareOrderButton } from "./ShareOrderButton";
import { TriggerConditionCell } from "./TriggerConditionCell";

/** 可编辑字段（Size / Price 两列）。 */
export type EditField = "price" | "size";

export interface PerpOrderRowActions {
  /** 交易写意图当前是否允许用户尝试。 */
  readonly cancelDisabled: boolean;
  /** 本行是否正在撤单（禁用 Cancel）。 */
  readonly cancelPending: boolean;
  readonly onCancel: () => void;
  /** 本行正在编辑的字段；null = 未进入编辑。 */
  readonly editingField: EditField | null;
  /** 本行有在途改单（禁用编辑 + Cancel）。 */
  readonly modifyPending: boolean;
  readonly onEdit: (field: EditField) => void;
  readonly onSubmitEdit: (field: EditField, rawInput: string) => void;
  readonly onCancelEdit: () => void;
  /** 切到本行市场（perps 唯一 active-market 写入口）。 */
  readonly onSelectMarket: () => void;
}

/** perps 挂单行视图模型：表级状态（撤单 / 改单 / 附带 TP/SL 详情）按行折好后下传。 */
export interface PerpOrderRowVM {
  readonly order: Order;
  readonly market: PerpMarket;
  /** 行内写入口（撤单 / 改单 / 切市场）；只读视角为 undefined。 */
  readonly actions?: PerpOrderRowActions;
  readonly onViewAttachedTpsl: () => void;
  /** 分享这张挂单到私信（SIGLA-2145）；只读视角不给。 */
  readonly onShare?: () => void;
}

function orderValueContent(order: Order): ReactNode {
  if (order.closesEntirePosition) return MISSING_ACCOUNT_ACTIVITY_VALUE;
  if (order.executionPrice.kind === "market") return <Trans context="order-type">Market</Trans>;
  const orderValue = order.orderValue;
  if (orderValue === undefined) return MISSING_ACCOUNT_ACTIVITY_VALUE;
  // 限价 / 市价两支同走「镜像权威值」门；原先按 hasLimitPrice 分 HALF_UP/FLOOR 的分叉在意图判据下
  // 不成立（ADR-0132 决策 1）。
  return quoteValueWithUnit(orderValue, <Trans>USDC</Trans>);
}

export function perpOpenOrderCells(row: PerpOrderRowVM): OpenOrderCells {
  const { order: o, market: m, actions } = row;
  const editable = actions !== undefined && !o.isChaseLeg;
  return {
    time: orderTimeCell(o.timestamp),
    type: chaseAwareOrderTypeCell(o.orderType, o.isChaseLeg),
    market: (
      <div className="flex items-center gap-1.5">
        {actions ? (
          <>
            <MarketNavigationButton
              displayName={m.coin}
              tone={o.isBuy ? "long" : "short"}
              onSelect={actions.onSelectMarket}
            />
            <AskBotButton attachment={{ kind: "order", coin: o.coin, oid: o.oid }} />
            {row.onShare !== undefined && <ShareOrderButton onShare={row.onShare} />}
          </>
        ) : (
          <span className={cn("font-bold", o.isBuy ? "text-long" : "text-short")}>{m.coin}</span>
        )}
      </div>
    ),
    direction: <div className={o.isBuy ? "text-long" : "text-short"}>{o.directionLabel}</div>,
    size: (
      <div>
        {/* 整仓 TP/SL 的零 size 是跟随仓位的协议哨兵，不是数量 0。 */}
        <EditableCell
          value={
            o.closesEntirePosition ? (
              <Trans>Close Position</Trans>
            ) : o.size.isZero() ? (
              MISSING_ACCOUNT_ACTIVITY_VALUE
            ) : (
              m.formatSizeFormatted(o.size)
            )
          }
          editInitial={o.size.isZero() ? "" : m.formatSizeForDisplay(o.size)}
          editable={editable && !o.size.isZero()}
          editing={actions?.editingField === "size"}
          pending={actions?.modifyPending ?? false}
          testId="order-sz"
          accepts={(raw) => m.acceptsSizeInput(raw)}
          onEdit={() => actions?.onEdit("size")}
          onSubmit={(raw) => actions?.onSubmitEdit("size", raw)}
          onCancel={() => actions?.onCancelEdit()}
        />
      </div>
    ),
    originalSize: (
      <div>
        {o.originalSize.isZero()
          ? MISSING_ACCOUNT_ACTIVITY_VALUE
          : m.formatSizeFormatted(o.originalSize)}
      </div>
    ),
    orderValue: <div>{orderValueContent(o)}</div>,
    price: (
      <div>
        <OrderPriceCell
          order={o}
          market={m}
          isModifiable={editable}
          editing={actions?.editingField === "price"}
          pending={actions?.modifyPending ?? false}
          onEdit={() => actions?.onEdit("price")}
          onSubmit={(raw) => actions?.onSubmitEdit("price", raw)}
          onCancel={() => actions?.onCancelEdit()}
        />
      </div>
    ),
    reduceOnly: <div>{o.reduceOnly ? <Trans>Yes</Trans> : <Trans>No</Trans>}</div>,
    triggerConditions: (
      <div>
        <TriggerConditionCell order={o} market={m} />
      </div>
    ),
    tpsl: <AttachedTpslCell order={o} onView={row.onViewAttachedTpsl} />,
    cancel: actions ? (
      <RowCancelButton
        disabled={actions.cancelDisabled || actions.modifyPending}
        pending={actions.cancelPending}
        onCancel={actions.onCancel}
      />
    ) : null,
  };
}
