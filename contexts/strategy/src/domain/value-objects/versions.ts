// 版本号（spec §4 / §7）：回测结果记录引擎版本，结果复用的键里也带它；DSL 版本跟着策略版本一起记（ADR-0225）。
// 引擎行为（成交、费用、取整、报告口径）一变就递增 ENGINE_VERSION，并更新黄金回测快照、在 ENGINE_CHANGELOG 写明原因。

/**
 * 1：首版（SIGLA-1869）。2：`state`，脚本由源码转译进沙箱执行（SIGLA-1870）。3：`ta.highest / lowest / change / stdev / rma /
 * tr / atr / bb / macd`（SIGLA-1979），以及只读持仓视图 `strategy.position_size / position_avg_price`（SIGLA-2044）；
 * 4：风控仓位 `qty_type: "risk"` 和 `strategy.notify`（SIG-203）。
 * 5：跨币与多周期 K 线查询 `candle(...)`（SIG-200）。
 * 6：`strategy.adjust_exits` 与只读的 `strategy.position_entry_id`（SIG-199，离场单管理规则的编译目标）；只加不改，成交与账本
 * 口径不变，引擎版本不动。
 * 7：资金费、K 线成交笔数与 UTC 开盘分量、持仓状态与开平仓根数（SIG-201）。
 * 8：突破挂单 `strategy.entry(..., { stop })`（SIG-204）。
 * 9：加仓 `strategy.add` 与按比例减仓 `strategy.close(id, { qty_percent })`（SIG-205，结构化 `add` / `reduce` 动作的编译目标）；
 * 账本随之加了加减仓（引擎 2026.11.6.4）。
 * 10：OI、mark/oracle 基差、24h 成交额及预测资金费率的分钟行情观察点（SIG-209）。
 * 11：离场单可挂带比例的止盈档（SIG-208）。
 * 旧 DSL 版本的脚本照常运行。
 */
export const DSL_VERSION = 11;

export const TIERED_TAKE_PROFIT_DSL_VERSION = 11;

/**
 * 加仓 / 减仓进 DSL 的版本（SIG-205）：`strategy.close` 的 `qty_percent` 只对这个版本起保存的脚本生效。之前版本的脚本照旧整仓平、
 * 不校验 `qty_percent`，在跑的部署与它当初的回测一致。
 */
export const SCALING_DSL_VERSION = 9;

/** 当前引擎版本：引擎行为一变就在 ENGINE_CHANGELOG 末尾追加一条。 */
export const ENGINE_VERSION = "2026.11.6.6";

export interface EngineChange {
  readonly version: string;
  /** 给用户看的变更说明（部署页展示，spec §7「引擎升级…写进变更记录并在部署页展示」）。 */
  readonly summary: string;
}

/**
 * 引擎变更记录（按先后，最后一条是当前版本）。运行中的部署随引擎升级立即生效，部署上记下每次升级与这里的说明
 * （SIGLA-1879）。各版本的开发说明：2026.11.1 首版（SIGLA-1869）；.1 离场单、限价单（SIGLA-1873）；.2 资金费、按分档强平
 * （SIGLA-1874）；.3 完整报告（SIGLA-1875）；.4 脚本进沙箱执行（SIGLA-1870）；2026.11.2.1 回测与模拟部署共用逐根推进的
 * 引擎会话（SIGLA-1877）。.4 与 2026.11.2.1 的成交与报告口径没变，黄金回测数值不变。2026.11.2.2：模拟部署盘中按 1m 成交
 * （SIGLA-1878），回测不变、黄金回测数值不变。2026.11.2.3：模拟部署换版本保留当前仓位的旧离场单（SIGLA-2038），回测不变。
 * 2026.11.6.1：回测与模拟按 HL 逐仓计保证金与强平（SIGLA-2036，ADR-0244），黄金回测数值变化见该提交说明。
 * 2026.11.6.4：加仓与按比例减仓（SIG-205）；不用它们的脚本成交与账本不变，黄金回测数值不变，只有报告里的引擎 / DSL 版本号变，
 * 另加一份加减仓样例。
 * 2026.11.6.5：接入分钟行情观察点并在回测报告附数据起点（SIG-209）。
 * 2026.11.6.6：分批止盈与部分成交的撮合与对账（SIG-208）。
 */
export const ENGINE_CHANGELOG: readonly EngineChange[] = [
  {
    version: "2026.11.1",
    summary: "First engine: close-only evaluation, market orders fill at the next open.",
  },
  {
    version: "2026.11.1.1",
    summary:
      "Exit orders (stop, take profit, trailing stop) and limit entries; fills record their trigger.",
  },
  {
    version: "2026.11.1.2",
    summary: "Hourly funding is settled, and positions are liquidated by HL margin tiers.",
  },
  {
    version: "2026.11.1.3",
    summary:
      "Full report: Sharpe / Sortino / Calmar, long and short stats, buy and hold, MAE / MFE per trade.",
  },
  {
    version: "2026.11.1.4",
    summary:
      "Scripts run in a sandbox; errors carry their source location; scripts get a persistent state object.",
  },
  {
    version: "2026.11.2.1",
    summary:
      "Backtests and paper deployments share one bar-by-bar engine; series look back at most 5000 bars.",
  },
  {
    version: "2026.11.2.2",
    summary:
      "Paper deployments fill stops, take profits, trailing stops and liquidations within the bar at 1-minute resolution; backtests are unchanged.",
  },
  {
    version: "2026.11.2.3",
    summary:
      "Paper deployments keep existing exit orders across script version switches until replaced, canceled or the current position closes; pending closes are kept, entries are canceled. Backtests are unchanged.",
  },
  {
    version: "2026.11.6.1",
    summary:
      "Backtests and paper deployments use HL isolated margin: entry notional / leverage, less entry fees plus funding. Liquidations forfeit only that position's margin; remaining cash can fund later entries. Existing positions past liquidation at the open are liquidated before pending market orders.",
  },
  {
    version: "2026.11.6.2",
    summary:
      "Risk sizing uses equity, stop distance and buying power. Strategy rules can send notifications.",
  },
  {
    version: "2026.11.6.3",
    summary:
      "Backtests and paper deployments fill stop-market and stop-limit entries when price reaches the breakout level.",
  },
  {
    version: "2026.11.6.4",
    summary:
      "Strategies can add to an open position and reduce it by a percentage. Adding averages the entry price and recomputes isolated margin and the liquidation price; reductions round down to Hyperliquid's size step. Stop and take profit orders cover the whole remaining position. A trade's MAE and MFE count each stretch with the size held at the time.",
  },
  {
    version: "2026.11.6.5",
    summary:
      "Strategies can observe open interest, mark/oracle basis, 24-hour volume and predicted funding at each bar close. Bot backtests report the first archived sample for each referenced coin and source. Deployment warmup uses a recent window of minute market data.",
  },
  {
    version: "2026.11.6.6",
    summary:
      "Strategies can take profit in multiple sized tiers while keeping a whole-position stop.",
  },
];

/** 某版本之后的变更（按先后）；不认识的版本 → 全部。 */
export function engineChangesSince(version: string): EngineChange[] {
  const index = ENGINE_CHANGELOG.findIndex((change) => change.version === version);
  return ENGINE_CHANGELOG.slice(index + 1);
}
