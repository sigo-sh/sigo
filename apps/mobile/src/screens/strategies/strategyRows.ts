// 策略列表一行的展示投影（SIGLA-1883，稿 `mobile-strategies`；2026-11-18 策略 UI 评审第 1 批）：一行一条策略 = 名字 + 状态一句
//（模式徽标 + Running / Paused / 1 running · 1 paused，只有一个部署时带市场）+ 归属 Bot + 迷你权益曲线 + 收益。在跑的看运行中部署
// 的合计（有实盘看实盘、否则看模拟：真钱与模拟资金不相加），没在跑的看最近一次回测。数字都是 strategy 侧算好的十进制串，运行 / 暂停
// 计数与有无实盘 / 模拟走 `runTally`，这里只挑字段，不做业务派生。
import type { StrategyBot, StrategyListItem } from "@sigla/strategy";
import { runTally } from "@sigla/strategy/shell";

export type RowStatus =
  | {
      readonly kind: "running";
      /** 运行中的部署数。 */
      readonly running: number;
      /** 暂停中的部署数。 */
      readonly paused: number;
      /** 只有一个活跃部署时它的市场（币 + 周期）；多个部署不写。 */
      readonly market: { readonly coin: string; readonly interval: string } | null;
    }
  | { readonly kind: "idle" };

export type RowValue =
  | { readonly kind: "running"; readonly returnPct: string; readonly netPnl: string }
  | { readonly kind: "backtest"; readonly returnPct: string }
  | { readonly kind: "backtest-failed" }
  | { readonly kind: "none" };

export type RowOrigin =
  | { readonly kind: "bot"; readonly bot: StrategyBot }
  | { readonly kind: "template"; readonly templateId: string }
  | null;

export interface StrategyRowModel {
  readonly id: string;
  readonly name: string;
  /** 有活跃的实盘部署（状态句里出 Live 徽标；收益与曲线看实盘）。 */
  readonly live: boolean;
  /** 有活跃的模拟部署（状态句里出 Paper 徽标）。 */
  readonly paper: boolean;
  readonly status: RowStatus;
  readonly origin: RowOrigin;
  /** 收益所属模式的合计权益迷你曲线（十进制串）；没在跑为 null。 */
  readonly curve: readonly string[] | null;
  readonly value: RowValue;
}

export function strategyRow(item: StrategyListItem): StrategyRowModel {
  const runs = item.activeRuns;
  const tally = runTally(runs);
  const totals = item.performance.live ?? item.performance.paper;
  const origin: RowOrigin =
    item.bot !== null
      ? { kind: "bot", bot: item.bot }
      : item.templateId !== null
        ? { kind: "template", templateId: item.templateId }
        : null;
  const base = {
    id: item.script.id,
    name: item.script.name,
    live: tally.live,
    paper: tally.paper,
    origin,
  };
  const only = runs.length === 1 ? runs[0] : undefined;
  if (tally.active > 0 && totals !== null) {
    return {
      ...base,
      status: {
        kind: "running",
        running: tally.running,
        paused: tally.paused,
        market:
          only === undefined
            ? null
            : { coin: only.deployment.config.coin, interval: only.deployment.config.interval },
      },
      curve: totals.curve.map((point) => point.equity),
      value: { kind: "running", returnPct: totals.returnPct, netPnl: totals.netPnl },
    };
  }
  const backtest = item.latestBacktest;
  return {
    ...base,
    status: { kind: "idle" },
    curve: null,
    value:
      backtest === null
        ? { kind: "none" }
        : backtest.outcome.status === "failed"
          ? { kind: "backtest-failed" }
          : { kind: "backtest", returnPct: backtest.outcome.result.summary.totalReturnPct },
  };
}
