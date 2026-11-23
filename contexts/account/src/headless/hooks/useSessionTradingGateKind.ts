import { deriveTradingGateKind, type TradingGateKind } from "../../domain/tradingReadiness";
import { useAccountContext } from "../providers/accountContext";

/**
 * 当前会话的门 **kind**（ADR-0108 决策 3：只给 kind，不给 `canAttempt` / `canSubmit`）。
 * 给壳侧 readiness adapter（mobile Enable Trading 视图投影）用；写路径消费成品动作。
 */
export function useSessionTradingGateKind(): TradingGateKind {
  return deriveTradingGateKind(useAccountContext().state);
}
