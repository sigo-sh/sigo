import { useChaseSessions } from "@sigla/perps";
import { useSpotChaseSessions } from "@sigla/spot";
import { countActiveChaseSessions } from "@sigla/trading-kernel";

/** Web 壳跨 Perps / Spot 的唯一 active Chase 聚合。 */
export function useActiveChaseCount(): number {
  return countActiveChaseSessions([...useChaseSessions(), ...useSpotChaseSessions()]);
}
