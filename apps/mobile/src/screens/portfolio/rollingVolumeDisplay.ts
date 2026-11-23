// 14D 滚动成交量的展示（SIGLA-1063 起于 Portfolio 14D Volume 卡，现为 Performance 区一行，SIGLA-788 抽出与 Fees 屏共用）。
// HL 未回 `dailyUserVlm` 时缺席 ⇒ 印 `--`（「没数据」不遮、不臆造 0）；有值则紧凑 USD + 隐私遮罩（ADR-0137）。
import type BigNumber from "bignumber.js";

import { compactUsd } from "../../platform/format/compactUsd";
import { maskBalance } from "../../platform/format/maskPnl";

export function formatRollingVolume(value: BigNumber | undefined, hideBalances: boolean): string {
  if (value === undefined) return "--";
  return maskBalance(compactUsd(value), hideBalances);
}
