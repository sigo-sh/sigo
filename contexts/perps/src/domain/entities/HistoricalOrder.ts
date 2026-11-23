/**
 * HistoricalOrder entity —— 订单历史的单条**状态事件**读投影（语义见 CONTEXT.md「订单历史读投影」）。
 *
 * 来源：HL `historicalOrders`（WS `userHistoricalOrders` 同形）。同一 oid 每次状态变迁一条，
 * `order` 快照是该时点状态（open 条 sz=原始量、filled 条 sz=0，mainnet 实测），故 Size /
 * Filled Size / Order Value 列的「有值 vs —」直接由快照派生，无需跨条目对账。
 *
 * 继承 Order 复用 directionLabel / filledSize / orderValue；叠加 status + statusTimestamp，
 * 状态展示（主文案 / 细分原因）归 `@sigla/portfolio` 的 `presentHistoricalOrderStatus`。
 */
import type { HistoricalOrderEntry } from "./AccountDto";
import { Order, orderFieldsFromOpenOrder, type OrderFields } from "./Order";

export interface HistoricalOrderFields extends OrderFields {
  readonly status: string;
  readonly statusTimestamp: number;
}

export class HistoricalOrder extends Order {
  readonly status: string;
  readonly statusTimestamp: number;

  constructor(fields: HistoricalOrderFields) {
    super(fields);
    this.status = fields.status;
    this.statusTimestamp = fields.statusTimestamp;
  }
}

/** 从 `HistoricalOrderEntry` DTO 构造 HistoricalOrder entity（快照字段同 Open Order 映射）。 */
export function historicalOrderFromEntry(raw: HistoricalOrderEntry): HistoricalOrder {
  return new HistoricalOrder({
    ...orderFieldsFromOpenOrder(raw.order),
    status: raw.status,
    statusTimestamp: raw.statusTimestamp,
  });
}
