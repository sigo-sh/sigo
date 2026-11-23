import type { TradingWriteAction, UnresolvedWriteAttemptControl } from "@sigla/account";

import type { SpotOrderConfirmation } from "../../domain/calculators/spotOrderConfirmation";
import type { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotSubmitAttempt } from "./resolveSpotOrderTicket";
import type { SpotOrderReceipt } from "./spotOrderFeedback";
import type { SpotOrderTicketController } from "./ticket/SpotOrderTicketRuntime";

/**
 * 本次提交尝试冻结的确认载荷：确认框与 `run()` 结果共用这一份（确认期间行情变化不改写它）。
 * 壳只读 `confirmation` 拼确认页。
 */
export interface SpotPlaceOrderConfirmPayload {
  readonly side: "buy" | "sell";
  readonly market: SpotMarket;
  readonly confirmation: SpotOrderConfirmation;
}

/**
 * place-order 的执行结果 = 交易写回执（ADR-0187）+ 本次尝试冻结的确认载荷（每个分支含 `unknown`
 * 都带，壳不重建）。壳只 `present(receipt)`，loading 读票据快照的 `submissionPhase`。
 */
export type SpotPlaceOrderResult = SpotOrderReceipt & {
  readonly attempt: SpotPlaceOrderConfirmPayload;
};

/** 动作侧原因 = 本次提交尝试（主原因 + 该聚焦的字段，ADR-0107 Addendum B2）。 */
export type SpotPlaceOrderAction = TradingWriteAction<SpotPlaceOrderResult, SpotSubmitAttempt> & {
  /** 本市场该侧的未决写尝试（ADR-0204）：用户确认「我已核实」即 `resolve()`。 */
  readonly unresolved: UnresolvedWriteAttemptControl;
};

export interface UseSpotPlaceOrderActionInput {
  readonly ticket: SpotOrderTicketController;
  readonly side: "buy" | "sell";
  /** 「下单前确认」开关（由壳读入，context 不反向依赖设置包）。 */
  readonly confirmBeforeOrder: boolean;
  readonly requestConfirmation: (pending: SpotPlaceOrderConfirmPayload) => Promise<boolean>;
}
