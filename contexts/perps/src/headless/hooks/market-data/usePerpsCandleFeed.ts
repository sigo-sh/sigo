import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

/** 当前壳共享 HL realtime 上的 Perps candle feed。 */
export function usePerpsCandleFeed() {
  return usePerpsRuntime().candles;
}
