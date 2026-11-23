import { BOT_CONFIG_KEYS, dailyBudgetSpendQuery, hostedDailyBudgetUsdOf } from "@sigla/bot/server";
import {
  fetchBalance,
  formatBalanceAmounts,
  providerBalanceVerdict,
  type ProviderBalanceThresholds,
  type ProviderBalanceVerdict,
  type ProviderTransport,
} from "@sigla/model-access/server";

import {
  runDailyBudgetCheck,
  type BudgetCircuitVerdict,
  type DailyBudgetCheckDeps,
  type DailyBudgetCheckOutcome,
  type DailyBudgetCircuitSpec,
} from "./dailyBudgetCircuit";
import { postFeishuText, type FeishuWebhook } from "./redline";

// 托管熔断（ADR-0239 §8，SIGLA-1951）的两个 cron：
// - 平台软闸（每 5 分钟）：机制与云电脑熔断共用（`dailyBudgetCircuit.ts`），键分开——查 AE 当日 `hosted_spend`，对 KV
//   `hosted.dailyBudgetUsd`，整键写 KV `hostedCircuit`。
// - 平台硬闸告警（每小时）：查 provider 预付余额，低于 KV `hosted.providerBalanceAlert`（按币种）或查不到都投飞书（低着就每小时提醒）。
// 判定在 `@sigla/bot/server`，这里只做查询、写 KV 与投递。告警走红线同一个飞书机器人（现有运营告警通道）。

/** 当日（UTC）托管总花费（micro-USD）。 */
export function hostedSpendQuery(dataset: string): string {
  return dailyBudgetSpendQuery(dataset, "hosted_spend");
}

const HOSTED_CIRCUIT: DailyBudgetCircuitSpec = {
  label: "hosted",
  spendEvent: "hosted_spend",
  configKey: BOT_CONFIG_KEYS.hosted,
  circuitKey: BOT_CONFIG_KEYS.hostedCircuit,
  budgetUsdOf: hostedDailyBudgetUsdOf,
  alertText: hostedCircuitAlertText,
};

export type HostedBudgetCheckDeps = DailyBudgetCheckDeps;
export type HostedBudgetCheckOutcome = DailyBudgetCheckOutcome;

/** 托管软闸：当日托管总花费对平台日预算，整键写 KV `hostedCircuit`。 */
export function runHostedBudgetCheck(
  deps: HostedBudgetCheckDeps,
): Promise<HostedBudgetCheckOutcome> {
  return runDailyBudgetCheck(HOSTED_CIRCUIT, deps);
}

/** 熔断翻转的飞书正文：只有金额与日期（指标里本来也没有用户信息）。 */
export function hostedCircuitAlertText(env: string, verdict: BudgetCircuitVerdict): string {
  return verdict.paused
    ? [
        `[Sigla Bot ${env}] 托管熔断：${verdict.day} 托管总花费 $${verdict.spentUsd} ≥ 平台日预算 $${verdict.budgetUsd}`,
        "影响：托管聊天回 hosted_unavailable、托管 Routine 不生效；BYOK 不受影响。次日 0 点（UTC）后下一次判定自动解除。",
        "处置：确认非异常后可调高 KV BOT_CONFIG.hosted.dailyBudgetUsd，≤ 5 分钟解除。",
      ].join("\n")
    : `[Sigla Bot ${env}] 托管熔断解除：${verdict.day} 托管总花费 $${verdict.spentUsd} < 平台日预算 $${verdict.budgetUsd}`;
}

export interface ProviderBalanceCheckDeps {
  /** 平台 key（Secrets Store 现读）。 */
  readonly apiKey: () => Promise<string>;
  readonly transport: ProviderTransport;
  /** 币种 → 告警阈值（KV `hosted.providerBalanceAlert`）。 */
  readonly thresholds: ProviderBalanceThresholds;
  readonly webhook: FeishuWebhook | undefined;
  /** 告警标题里的部署环境名（testnet / mainnet）。 */
  readonly env: string;
  readonly fetcher?: typeof fetch;
}

export type ProviderBalanceCheckOutcome = ProviderBalanceVerdict & { readonly alerted: boolean };

/**
 * 查托管 provider（第一阶段只有 DeepSeek，SIGLA-1944）的预付余额 → 低于阈值、或查不到（端点失败 / 平台 key 失效 / 没有已配阈值的
 * 币种）都投飞书：硬上限的监视失明本身就要人看。
 */
export async function runProviderBalanceCheck(
  deps: ProviderBalanceCheckDeps,
): Promise<ProviderBalanceCheckOutcome> {
  const balance = await fetchBalance("deepseek", await deps.apiKey(), null, deps.transport);
  const verdict = providerBalanceVerdict(balance, deps.thresholds);
  if (verdict.kind === "ok" || deps.webhook === undefined) return { ...verdict, alerted: false };
  await postFeishuText(deps.webhook, providerBalanceAlertText(deps, verdict), deps.fetcher);
  return { ...verdict, alerted: true };
}

function providerBalanceAlertText(
  deps: ProviderBalanceCheckDeps,
  verdict: ProviderBalanceVerdict,
): string {
  const money = (currency: string, amount: string) => formatBalanceAmounts([{ currency, amount }]);
  const headline =
    verdict.kind === "unknown"
      ? `托管 provider 预付余额查不到（余额端点失败 / 平台 key 失效 / 余额币种没有配阈值；实际返回币种：${verdict.currencies.length > 0 ? verdict.currencies.join("、") : "无"}）`
      : `托管 provider 预付余额低：DeepSeek ${money(verdict.currency, verdict.amount)} < 告警阈值 ${money(verdict.currency, verdict.threshold)}`;
  return [
    `[Sigla Bot ${deps.env}] ${headline}`,
    "处置：核对 DeepSeek 账户与平台 key 并充值（余额即平台花费的物理上限，耗尽时全部托管调用失败）；阈值（按币种）在 KV BOT_CONFIG.hosted.providerBalanceAlert。",
  ].join("\n");
}
