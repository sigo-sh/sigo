/**
 * FundingAssets — 弹窗 Asset 下拉的**展示投影**（SIGLA-294）。
 *
 * 这里**不持有任何资产清单**：可选资产与选中项由 `@sigla/funds` 的
 * `useFundingCapabilitySelection` 给出（capability 集合的投影），本文件只把它映射成下拉的
 * value / label。资产选择器只展示符号，不画资产图标。
 */
import type { FundingAssetOption as FundingCapabilityAssetOption } from "@sigla/funds";

export interface FundingAssetOption {
  readonly value: string;
  readonly label: string;
}

export function fundingAssetOptions(
  options: readonly FundingCapabilityAssetOption[],
): readonly FundingAssetOption[] {
  return options.map(({ symbol }) => ({ value: symbol, label: symbol }));
}
