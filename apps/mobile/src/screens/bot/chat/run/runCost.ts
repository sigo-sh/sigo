// 运行详情的约花费展示：纯解析在 `@sigla/bot` 的 `parseRunCost`，USD 估值口径归壳（`platform/format`）。
import { parseRunCost } from "@sigla/bot/shell";

import { formatEstimatedUsd } from "../../../../platform/format/usd";

export function formatRunCost(costEstimateUsd: string | null): string | null {
  const cost = parseRunCost(costEstimateUsd);
  return cost === null ? null : formatEstimatedUsd(cost);
}
