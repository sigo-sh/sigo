// 运行详情的约花费展示：纯解析在 `@sigla/bot` 的 `parseRunCost`，USD 估值口径归壳。
// 单轮常见 $0.000x——两位小数会舍成 `$0.00`（读作「免费」），故不足一分印 `< $0.01`；其余走 kernel 的镜像门（HALF_UP）。
import { parseRunCost } from "@sigla/bot/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";

const SUB_CENT = "0.01";

export function formatRunCost(costEstimateUsd: string | null): string | null {
  const cost = parseRunCost(costEstimateUsd);
  if (cost === null) return null;
  if (cost.isGreaterThan(0) && cost.isLessThan(SUB_CENT)) return "< $0.01";
  return `≈ $${formatOfficialQuote(cost)}`;
}
