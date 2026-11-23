import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

/** 当前壳共享 HL realtime 上的 Spot candle feed。 */
export function useSpotCandleFeed() {
  return useSpotRuntime().candles;
}
