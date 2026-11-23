/**
 * useTradingIntentGate —— 交易写路径的**门裁决**（account headless，ADR-0108 决策 2）。
 *
 * 只回答「这个身份现在能不能表达 / 能不能提交写动作」三个字段，刻意不带 Enable Trading 连签流程
 * （那半边归 `useEnableTrading`）：一个十几成员的门摆在写入口面前，就会被拿去拼第二套判据。
 *
 * 状态源 = `@sigla/account` AuthSession 快照（经各壳 auth context，ADR-0055），
 * 判定唯一真源 = `deriveTradingIntentGate`（平台中立，两壳共享）。
 */
import { deriveTradingIntentGate, type TradingIntentGate } from "../../domain/tradingReadiness";
import { useAccountContext } from "../providers/accountContext";

export function useTradingIntentGate(): TradingIntentGate {
  return deriveTradingIntentGate(useAccountContext().state);
}
