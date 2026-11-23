/**
 * Funding Comparison 搜索投影（SIGLA-1368）：按 coin 大小写不敏感子串匹配（官方页原文，
 * `so` 命中 SOL/SOPH/RESOLV 这类子串，无空态文案由壳渲染空表）。
 */
import type { FundingComparisonRow } from "../../domain/entities/FundingComparisonRow";

export function projectFundingComparisonSearch(
  rows: readonly FundingComparisonRow[],
  query: string,
): readonly FundingComparisonRow[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery === "") return rows;
  return rows.filter((row) => row.coin.toLowerCase().includes(normalizedQuery));
}
