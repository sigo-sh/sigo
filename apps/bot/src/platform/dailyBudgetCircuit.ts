import {
  BudgetCircuitStateSchema,
  dailyBudgetSpendQuery,
  microUsdToUsd,
  type BudgetCircuitState,
} from "@sigla/bot/server";
import { dailyBudgetExceeded } from "@sigla/model-access/server";

import { postFeishuText, type AnalyticsSqlPort, type FeishuWebhook } from "./redline";

// 平台软闸的聚合 cron（ADR-0239 §8 / ADR-0255 §8，SIGLA-1951 / SIGLA-2202）：托管与云电脑同一机制、分开的键。
// 每 5 分钟查 AE 当日（UTC）该类花费总和，对 KV 里各自的日预算判熔断，整键写各自的熔断标记（`hostedCircuit` / `computerCircuit`）；
// DO 现读它（≤ 60 s 生效）。状态翻转时投飞书，投递失败下一次判定重投。判定在 `@sigla/bot/server`，这里只做查询、写 KV 与投递。

/** 计费类别的聚合口径：AE 事件名（blob1）+ 运营参数 / 熔断标记各自的 KV 键 + 告警正文。 */
export interface DailyBudgetCircuitSpec {
  /** 告警日志里的事件名前缀：`hosted_circuit_alert_failed` / `computer_circuit_alert_failed`。 */
  readonly label: "hosted" | "computer";
  /** AE 事件名（blob1）：`hosted_spend` / `computer_spend`。 */
  readonly spendEvent: "hosted_spend" | "computer_spend";
  /** 运营参数所在的 KV 键（`hosted` / `computer`）：读它的 `dailyBudgetUsd`。 */
  readonly configKey: string;
  /** 熔断标记的 KV 键（`hostedCircuit` / `computerCircuit`）。 */
  readonly circuitKey: string;
  /** 该键的日预算读法（缺键 / 读失败 / 非法 → 代码缺省）。 */
  readonly budgetUsdOf: (raw: unknown) => string;
  /** 熔断 / 解除的告警正文。 */
  readonly alertText: (env: string, verdict: BudgetCircuitVerdict) => string;
}

/** AE 回的 SUM（number / 十进制串 / 没有数据点时 null）→ micro-USD 十进制串，读不懂当 0。 */
function spentMicroUsdOf(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value !== "") return value;
  return "0";
}

function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export interface DailyBudgetCheckDeps {
  readonly sql: AnalyticsSqlPort;
  readonly dataset: string;
  readonly kv: KVNamespace;
  /** 未配置（secret 没录）= 只写 KV、记日志，不投递。 */
  readonly webhook: FeishuWebhook | undefined;
  /** 告警标题里的部署环境名（testnet / mainnet）。 */
  readonly env: string;
  readonly now: () => Date;
  readonly fetcher?: typeof fetch;
}

export interface DailyBudgetCheckOutcome {
  /** 与上一次判定相比翻转了（上一次缺 / 读不懂当未熔断）。 */
  readonly changed: boolean;
  /** 这一次投出了翻转告警（含重投上一次没投出去的）。 */
  readonly alerted: boolean;
  readonly state: BudgetCircuitState;
}

/** 这一次判定的依据（告警正文与熔断标记共用的字段）。 */
export type BudgetCircuitVerdict = Pick<
  BudgetCircuitState,
  "paused" | "day" | "spentUsd" | "budgetUsd"
>;

/**
 * 查当日该类总花费 → 对平台日预算判熔断 → 整键写 KV 熔断标记（每次都写：`checkedAt` 是运营排查依据，也让 DO 看到的判定不超过一个
 * cron 周期）。查询失败 / 预算读失败直接抛、不碰 KV（保留上一次判定，不拿缺省预算顶替运营调过的值；cron 记 `*_budget_check_failed`）。
 * 翻转告警投递失败不抛：`notifiedPaused` 留旧值，下一次判定重投。
 */
export async function runDailyBudgetCheck(
  spec: DailyBudgetCircuitSpec,
  deps: DailyBudgetCheckDeps,
): Promise<DailyBudgetCheckOutcome> {
  const [result, config, previous] = await Promise.all([
    deps.sql.query<{ spent_micro_usd: unknown }>({
      query: dailyBudgetSpendQuery(deps.dataset, spec.spendEvent),
    }),
    // 不走 fail-soft 的 readJson：KV 抖动时宁可这一拍不判
    deps.kv.get(spec.configKey, "json"),
    readPrevious(deps.kv, spec.circuitKey),
  ]);
  const now = deps.now();
  const spentUsd = microUsdToUsd(spentMicroUsdOf(result.data[0]?.spent_micro_usd));
  const budgetUsd = spec.budgetUsdOf(config);
  const verdict: BudgetCircuitVerdict = {
    paused: dailyBudgetExceeded(spentUsd, budgetUsd),
    day: utcDay(now),
    spentUsd,
    budgetUsd,
  };
  const previousPaused = previous?.paused ?? false;
  const notified = previous?.notifiedPaused ?? previousPaused;
  const alerted =
    verdict.paused !== notified && deps.webhook !== undefined
      ? await postCircuitAlert(deps, spec, deps.webhook, verdict)
      : false;
  const state: BudgetCircuitState = {
    v: 1,
    ...verdict,
    checkedAt: now.toISOString(),
    // 没配 webhook = 无需投递，视同已通知
    notifiedPaused: alerted || deps.webhook === undefined ? verdict.paused : notified,
  };
  await deps.kv.put(spec.circuitKey, JSON.stringify(state));
  return { changed: verdict.paused !== previousPaused, alerted, state };
}

async function readPrevious(
  kv: KVNamespace,
  circuitKey: string,
): Promise<BudgetCircuitState | null> {
  try {
    const parsed = BudgetCircuitStateSchema.safeParse(await kv.get(circuitKey, "json"));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** 投一次翻转告警；失败只记日志、回 false（下一次判定重投）。 */
async function postCircuitAlert(
  deps: DailyBudgetCheckDeps,
  spec: DailyBudgetCircuitSpec,
  webhook: FeishuWebhook,
  verdict: BudgetCircuitVerdict,
): Promise<boolean> {
  try {
    await postFeishuText(webhook, spec.alertText(deps.env, verdict), deps.fetcher);
    return true;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: `${spec.label}_circuit_alert_failed`,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
    return false;
  }
}
