import { safeBN, safeBNNullable } from "../money/Money";

interface HistoryPoint {
  readonly timestamp: number;
  readonly value: string;
}

/**
 * 对齐官方前端实际实现（app.hyperliquid.xyz bundle 的 running-peak 算法），而非 doc 字面
 * 「所有 end > start 穷举」：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/miscellaneous-ui#max-drawdown
 *
 * - 峰值 PnL 初值 0、分母初值 0；分母为 0 时该点回撤记 0
 * - `pnl >= 峰值` 时刷新峰值，分母换成同下标（非同时间戳）的 account value
 * - 只从 PnL 新高起算：低于历史峰值的局部高点不作为起点（doc 字面穷举会把它们算进去，
 *   小本金阶段的回撤会被放大，实测 30D 47.78% vs 官方 21.90%）
 */
export function calculateMaxDrawdownPct(
  accountValueHistory: ReadonlyArray<HistoryPoint>,
  pnlHistory: ReadonlyArray<HistoryPoint>,
  startTime?: number,
): string {
  let peakPnl = safeBN(0);
  let peakAccountValue = safeBN(0);
  let maxDrawdown = safeBN(0);

  pnlHistory.forEach((point, index) => {
    // Vault 个人回撤从入场起算，仍按原下标对齐账户价值（官方 gce）。
    if (startTime && point.timestamp < startTime) return;
    const pnl = safeBNNullable(point.value);
    if (!pnl?.isFinite()) return;

    if (!peakAccountValue.isZero()) {
      const drawdown = peakPnl.minus(pnl).dividedBy(peakAccountValue);
      if (drawdown.gt(maxDrawdown)) maxDrawdown = drawdown;
    }

    if (pnl.gte(peakPnl)) {
      peakPnl = pnl;
      const accountValue = safeBNNullable(accountValueHistory[index]?.value);
      if (accountValue?.isFinite()) peakAccountValue = accountValue;
    }
  });

  return maxDrawdown.multipliedBy(100).toFixed();
}
