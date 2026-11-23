import type { TradingWriteAction, UnresolvedWriteAttemptControl } from "@sigla/account";

import type { OrderConfirmation } from "../../../domain/calculators/orderConfirmationSummary";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import type { PerpsOrderReceipt } from "../submit/orderFeedback";
import type { PerpsOrderTicketController } from "./PerpsOrderTicketRuntime";
import type {
  PerpsOrderTicketFields,
  PerpsSideVerdict,
  PerpsSubmitAttempt,
} from "./resolveOrderTicket";

/**
 * 本次提交尝试冻结的确认载荷：确认框与 `run()` 结果共用这一份（确认期间行情变化不改写它）。
 * 壳只读 `confirmation` 拼确认页；`fields` / `verdict` 供杠杆 Tag、保证金与强平价行。
 */
export interface PerpsPlaceOrderConfirmPayload {
  readonly side: OrderSide;
  readonly market: PerpMarket;
  readonly confirmation: OrderConfirmation;
  readonly fields: PerpsOrderTicketFields;
  readonly verdict: PerpsSideVerdict;
}

/**
 * place-order 的执行结果 = 交易写回执（ADR-0187）+ 本次尝试冻结的确认载荷（每个分支含
 * `unknown` 都带，壳不重建）。壳只 `present(receipt)`，loading 读票据快照的 `submissionPhase`。
 */
export type PerpsPlaceOrderResult = PerpsOrderReceipt & {
  readonly attempt: PerpsPlaceOrderConfirmPayload;
};

export interface PerpsPlaceOrderActionInput {
  readonly ticket: PerpsOrderTicketController;
  readonly side: OrderSide;
  /** 「下单前确认」开关（`@sigla/trade-settings`，由壳读入以免 context 反向依赖设置包）。 */
  readonly confirmBeforeOrder: boolean;
  /** 打开壳侧确认宿主；resolve(true) = 确认。 */
  readonly requestConfirmation: (pending: PerpsPlaceOrderConfirmPayload) => Promise<boolean>;
}

/**
 * 动作侧原因 = 本次提交尝试（主原因 + 该聚焦的字段，ADR-0107 Addendum B2）。
 * `unresolved` = 本市场该侧的未决写尝试（ADR-0204）：用户确认「我已核实」即 `resolve()`。
 */
export type PerpsPlaceOrderAction = TradingWriteAction<
  PerpsPlaceOrderResult,
  PerpsSubmitAttempt
> & {
  readonly unresolved: UnresolvedWriteAttemptControl;
};
