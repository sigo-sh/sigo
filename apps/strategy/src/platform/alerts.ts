import {
  alertQueries,
  evaluateStrategyAlerts,
  type CollectionHealth,
  type StrategyAlert,
  type StrategyAlertConfig,
} from "@sigla/strategy/server";

import { postFeishuText, type FeishuWebhook } from "./feishu";

// 告警检查（SIGLA-1886，spec §9）：每小时一轮（Cron），查 strategy 自己的 Analytics Engine dataset + 采集 DO 的健康度，
// 判定在 `@sigla/strategy/server`（evaluateStrategyAlerts），命中就推飞书（和 Bot 红线同一个群）。这里只做查询与投递。
// HL 权重逼近上限归 Bot 的红线 cron（strategy 往 Bot 的 dataset 写 `hl_request`，ADR-0231 §3）。

/** Analytics SQL binding 的最小端口（`env.ANALYTICS_SQL`；测试可替身）。 */
export interface AnalyticsSqlPort {
  query<T extends Record<string, unknown>>(request: {
    readonly query: string;
    readonly params?: Readonly<Record<string, string | number | boolean | null>>;
  }): Promise<{ readonly data: readonly T[] }>;
}

function finite(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
}

type EvaluationRow = { outcome: string; n: number };

/** 按结局分组的计数 → 总数与没成功的（非 `ok` 都算：脚本出错、被沙箱掐掉、沙箱本身失败）。 */
function tally(rows: readonly EvaluationRow[]) {
  const total = rows.reduce((sum, row) => sum + finite(row.n), 0);
  const ok = rows
    .filter((row) => row.outcome === "ok")
    .reduce((sum, row) => sum + finite(row.n), 0);
  return { total, failed: total - ok };
}

function alertLine(alert: StrategyAlert): string {
  switch (alert.kind) {
    case "collection_lagging":
      return `· 行情采集落后：${alert.laggingCoins} 个币落后超过 1 根 15m（最多 ${alert.maxLagBars} 根）`;
    case "evaluation_failures":
      return `· 模拟部署求值失败率突增：过去 1 h 失败 ${alert.lastHour.failed}/${alert.lastHour.total}（此前 24 h ${alert.baseline.failed}/${alert.baseline.total}）`;
    case "sandbox_workers_over_budget":
      return `· 沙箱 Dynamic Worker 超预算：今天已用 ${alert.count} 个（预算 ${alert.budget}）`;
    case "reconcile_mismatch":
      return `· 聚合 K 线与 HL 对账不一致：过去 1 h ${alert.count} 次`;
    case "predicted_fundings_failed":
      return `· 预测资金费率采集连续失败：过去 1 h 记录到连续 ${alert.attempts} 次，失败分钟留空`;
    case "stream_down":
      return `· 行情 WebSocket 过去 1 h 最长断开 ${alert.downMinutes} 分钟：期间 15m 采集回退 REST，实盘账户读取的权重余量变小`;
    case "asset_ctx_stalled":
      return `· assetCtx 分钟行情停滞（连续缺采或待写入 R2）：${alert.stalledMinutes} 分钟`;
  }
}

/** 飞书告警正文：只有计数（指标里本来也没有用户信息，spec §9）。 */
export function strategyAlertText(env: string, alerts: readonly StrategyAlert[]): string {
  return [
    `[Sigla Strategy ${env}] 策略脚本告警（${alerts.length} 条）`,
    ...alerts.map(alertLine),
    "明细：采集事件看采集 DO 的 recentEvents，指标查 Analytics Engine 的 sigla_strategy_* dataset。",
  ].join("\n");
}

export interface StrategyAlertDeps {
  readonly sql: AnalyticsSqlPort;
  readonly dataset: string;
  readonly config: StrategyAlertConfig;
  /** 采集健康度：不采集的环境（staging）回 null。 */
  readonly collection: () => Promise<CollectionHealth | null>;
  /** 未配置（secret 没录）= 只记日志不投递。 */
  readonly webhook: FeishuWebhook | undefined;
  /** 告警标题里的部署环境（testnet / mainnet）。 */
  readonly env: string;
  readonly fetcher?: typeof fetch;
}

export type StrategyAlertOutcome =
  | { readonly kind: "clear" }
  /** 命中但没录 webhook：只记日志。 */
  | { readonly kind: "breached"; readonly alerts: readonly StrategyAlert[] }
  | { readonly kind: "alerted"; readonly alerts: readonly StrategyAlert[] };

/** 查询 → 判定 → 命中则投飞书。查询 / 投递失败直接抛（cron 记 `strategy_alert_check_failed`）。 */
export async function runStrategyAlerts(deps: StrategyAlertDeps): Promise<StrategyAlertOutcome> {
  const queries = alertQueries(deps.dataset);
  const [lastHour, baseline, workers, collection] = await Promise.all([
    deps.sql.query<EvaluationRow>({ query: queries.evaluations }),
    deps.sql.query<EvaluationRow>({ query: queries.evaluationBaseline }),
    deps.sql.query<{ n: number }>({ query: queries.sandboxWorkers }),
    deps.collection(),
  ]);
  const alerts = evaluateStrategyAlerts(
    {
      evaluations: { lastHour: tally(lastHour.data), baseline: tally(baseline.data) },
      sandboxWorkersToday: finite(workers.data[0]?.n),
      collection,
    },
    deps.config,
  );
  if (alerts.length === 0) return { kind: "clear" };
  if (deps.webhook === undefined) return { kind: "breached", alerts };
  await postFeishuText(deps.webhook, strategyAlertText(deps.env, alerts), deps.fetcher);
  return { kind: "alerted", alerts };
}
