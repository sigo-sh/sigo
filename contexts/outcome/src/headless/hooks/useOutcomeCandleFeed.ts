import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

/** 当前壳共享 HL realtime 上的 Outcome candle feed。 */
export function useOutcomeCandleFeed() {
  return useOutcomeRuntime().candles;
}
