import {
  BOT_CONFIG_KEYS,
  computerDailyBudgetUsdOf,
  dailyBudgetSpendQuery,
} from "@sigla/bot/server";

import {
  runDailyBudgetCheck,
  type BudgetCircuitVerdict,
  type DailyBudgetCheckDeps,
  type DailyBudgetCheckOutcome,
  type DailyBudgetCircuitSpec,
} from "./dailyBudgetCircuit";

// 云电脑熔断（ADR-0255 §8，SIGLA-2202）：机制同托管熔断（`dailyBudgetCircuit.ts`）、键分开——每次运行秒结算写 AE `computer_spend`，
// cron 每 5 分钟聚合当日（UTC）总花费，达到 KV `computer.dailyBudgetUsd` 即整键写 KV `computerCircuit`；`BotComputer` 起机前现读
// （≤ 60 s 生效），熔断期间对所有所有者（含 BYOK）不起新机、`computer__*` 回 `computer_unavailable`，托管聊天不受影响。

/** 当日（UTC）云电脑总花费（micro-USD）。 */
export function computerSpendQuery(dataset: string): string {
  return dailyBudgetSpendQuery(dataset, "computer_spend");
}

const COMPUTER_CIRCUIT: DailyBudgetCircuitSpec = {
  label: "computer",
  spendEvent: "computer_spend",
  configKey: BOT_CONFIG_KEYS.computer,
  circuitKey: BOT_CONFIG_KEYS.computerCircuit,
  budgetUsdOf: computerDailyBudgetUsdOf,
  alertText: computerCircuitAlertText,
};

export type ComputerBudgetCheckDeps = DailyBudgetCheckDeps;
export type ComputerBudgetCheckOutcome = DailyBudgetCheckOutcome;

/** 云电脑软闸：当日云电脑总花费对平台日预算，整键写 KV `computerCircuit`。 */
export function runComputerBudgetCheck(
  deps: ComputerBudgetCheckDeps,
): Promise<ComputerBudgetCheckOutcome> {
  return runDailyBudgetCheck(COMPUTER_CIRCUIT, deps);
}

/** 熔断翻转的飞书正文：只有金额与日期（指标里本来也没有用户信息）。对外不提预算，只说「云电脑暂时不可用」。 */
export function computerCircuitAlertText(env: string, verdict: BudgetCircuitVerdict): string {
  return verdict.paused
    ? [
        `[Sigla Bot ${env}] 云电脑熔断：${verdict.day} 云电脑总花费 $${verdict.spentUsd} ≥ 平台日预算 $${verdict.budgetUsd}`,
        "影响：所有所有者（含 BYOK）的 computer__* 不起新机、回 computer_unavailable；已在跑的命令跑完；托管聊天不受影响。次日 0 点（UTC）后下一次判定自动解除。",
        "处置：确认非异常后可调高 KV BOT_CONFIG.computer.dailyBudgetUsd，≤ 5 分钟解除。",
      ].join("\n")
    : `[Sigla Bot ${env}] 云电脑熔断解除：${verdict.day} 云电脑总花费 $${verdict.spentUsd} < 平台日预算 $${verdict.budgetUsd}`;
}
