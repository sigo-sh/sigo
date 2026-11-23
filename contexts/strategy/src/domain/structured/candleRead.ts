import { FUNDING_FIELDS, type CandleRead } from "../signal/candleObservation";
import type { StructuredObservation } from "./definition";

/** 只有需要读归档的观察点参加选择器和投影预算。 */
export function archivedCandleRead(
  observation: StructuredObservation,
  barsAgo: number,
): CandleRead | undefined {
  if (observation.kind === "funding")
    return [FUNDING_FIELDS[observation.field], observation.coin ?? null, null, barsAgo];
  if (observation.kind === "market")
    return [observation.field, observation.coin ?? null, null, barsAgo];
  if (observation.kind === "candle" && observation.field === "tradeCount")
    return [observation.field, observation.coin ?? null, observation.interval ?? null, barsAgo];
  if (
    observation.kind === "price" &&
    (observation.coin !== undefined || observation.interval !== undefined)
  )
    return [observation.field, observation.coin ?? null, observation.interval ?? null, barsAgo];
  return undefined;
}
