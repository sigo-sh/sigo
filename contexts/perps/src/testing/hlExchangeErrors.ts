/**
 * 测试摆设：HL `/exchange` 写路径的两类异常（壳测试摆 `exchange.*` 替身的 reject 值用）。
 *
 * 壳不直接依赖 `@nktkas/hyperliquid`；内核按异常类型分「确定被拒 / 结果不明」（`exchangeWriteAck`），
 * 摆错类型就测成了另一条分支，故由 perps 出门给出与 SDK 同型的异常。
 */
import { ApiRequestError } from "@nktkas/hyperliquid";

/** HL 明确拒绝（`{"status":"err","response":<原因>}`，SDK 抛 `ApiRequestError`）⇒ 内核归 rejected。 */
export function hlRejectError(message: string): Error {
  return new ApiRequestError({ status: "err", response: message }, message);
}

/** 传输层异常（断网 / 超时）：不携带 HL 裁决 ⇒ 内核归 unknown。 */
export function hlTransportError(message: string): Error {
  return new TypeError(message);
}
