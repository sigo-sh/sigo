// Bot 资料页 Strategies 区的行（SIGLA-2190，稿 `mobile-bot-detail`）：这个 Bot 建的策略，行样式同策略列表（`StrategyListRow`），
// 但实盘与模拟各自一行、不合计（Paper 是模拟资金），也不写归属 Bot（都是它建的）。没在跑的照策略列表看最近一次回测。数字都是
// strategy 侧算好的十进制串，运行 / 暂停计数走 `runTally`，这里只挑字段，不做业务派生（同 `strategyRows`）。
import type { DeploymentMode, StrategyListItem } from "@sigla/strategy";
import { runTally } from "@sigla/strategy/shell";

import { strategyRow, type StrategyRowModel } from "../strategies/strategyRows";

export interface BotStrategyRow {
  /** 点进的策略。 */
  readonly scriptId: string;
  /** `id` 带模式（一条策略可能两行）。 */
  readonly row: StrategyRowModel;
}

const MODES: readonly DeploymentMode[] = ["live", "paper"];

export function botStrategyRows(items: readonly StrategyListItem[]): BotStrategyRow[] {
  return items.flatMap((item): BotStrategyRow[] => {
    const scriptId = item.script.id;
    const running = MODES.flatMap((mode) => {
      const totals = item.performance[mode];
      const runs = item.activeRuns.filter((run) => run.deployment.mode === mode);
      const lead = runs[0];
      const tally = runTally(runs);
      return totals === null || lead === undefined ? [] : [{ mode, totals, runs, lead, tally }];
    });
    if (running.length === 0) return [{ scriptId, row: { ...strategyRow(item), origin: null } }];
    return running.map(({ mode, totals, runs, lead, tally }) => ({
      scriptId,
      row: {
        id: `${scriptId}-${mode}`,
        name: item.script.name,
        live: mode === "live",
        paper: mode === "paper",
        origin: null,
        // 状态句同策略列表（2026-11-18 策略 UI 评审第 1 批）：运行 / 暂停分开数，只有一个部署时带市场
        status: {
          kind: "running",
          running: tally.running,
          paused: tally.paused,
          market:
            runs.length === 1
              ? { coin: lead.deployment.config.coin, interval: lead.deployment.config.interval }
              : null,
        },
        curve: totals.curve.map((point) => point.equity),
        value: { kind: "running", returnPct: totals.returnPct, netPnl: totals.netPnl },
      },
    }));
  });
}
