/**
 * Sigla 策略脚本 Worker 入口（ADR-0227）：独立于 apps/bot、apps/server 发版。只放壳：DO 类装配 / 路由 / bindings / Cron（采集 +
 * 每小时告警检查，SIGLA-1886）/ 沙箱 tail 入口 / Queue consumer（交易执行环境的 kill switch 事件，SIG-90）；
 * 领域、用例、引擎在 `@sigla/strategy/server`。与 server 只经单向 service binding RPC（会话验证）；apps/bot 经命名入口
 * `StrategyRpc` 代所有者读写策略（SIGLA-1876，ADR-0231 §2）。
 */
import { reportError } from "@sigla/observability/cloudflare";
import { DEFAULT_ALERT_CONFIG } from "@sigla/strategy/server";

import { createStrategyApp } from "./app";
import type { Env } from "./bindings";
import { ARCHIVE_COLLECTOR_NAME } from "./collector/ArchiveCollector";
import { StrategyOwner as StrategyOwnerDurableObject } from "./owner/StrategyOwner";
import { runStrategyAlerts } from "./platform/alerts";
import { isArchiveCollector } from "./platform/marketArchive";
import {
  observeStrategy,
  observeStrategyDurableObject,
  observeStrategyEntrypoint,
} from "./platform/observability";
import {
  consumeExecutionDeadLetters,
  consumeExecutionStrategyEvents,
  isDeadLetterQueue,
} from "./routes/executionEvents";
import { StrategyRpc as StrategyRpcEntrypoint } from "./routes/strategyRpc";

export { ArchiveCollector } from "./collector/ArchiveCollector";
// 所有者 DO 经 Sentry 包裹（SIG-56）：DO 内发起的实盘写 RPC / 推送信封带得上 trace。
export const StrategyOwner = observeStrategyDurableObject(StrategyOwnerDurableObject);
// 同名类型：`wrangler types` 生成的 `DurableObjectNamespace<import("./index").StrategyOwner>` 要的是实例类型。
export type StrategyOwner = StrategyOwnerDurableObject;
export const StrategyRpc = observeStrategyEntrypoint(StrategyRpcEntrypoint);
export { SandboxTailer } from "./sandbox/SandboxTailer";

/** 告警检查的 Cron（每小时第 9 分，两个环境都配，SIGLA-1886）；别的 Cron（production 的每 15 分钟）唤醒采集 DO。 */
const ALERT_CRON = "9 * * * *";

const app = createStrategyApp();

/**
 * 行情归档采集 Cron（每 15 分钟，只在 production 配了 trigger，SIGLA-1871）：只负责唤醒单例采集 DO 排任务，节流与进度
 * 在 DO 里。staging 只读同一个桶——没有 Cron；角色不是 collector 时这里也直接返回（防误配）。
 */
async function wakeArchiveCollector(env: Env, scheduledTime: number): Promise<void> {
  if (!isArchiveCollector(env)) return;
  try {
    await env.ARCHIVE_COLLECTOR.getByName(ARCHIVE_COLLECTOR_NAME).tick(scheduledTime);
  } catch (error) {
    reportError(error);
    console.error(
      JSON.stringify({
        event: "archive_tick_failed",
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

/** 每天沙箱 Worker 预算（部署 var）；没配或不是正整数用缺省。 */
function sandboxWorkersPerDay(env: Env): number {
  const value = Number(env.SANDBOX_WORKERS_PER_DAY);
  return Number.isSafeInteger(value) && value > 0
    ? value
    : DEFAULT_ALERT_CONFIG.sandboxWorkersPerDay;
}

/**
 * 告警检查（每小时，SIGLA-1886，spec §9）：查 strategy 的 dataset + 采集 DO 的健康度，命中推飞书。运营日志只记命中的告警种类
 * （无用户信息、无脚本内容）。没绑 Analytics SQL（本地）就跳过。
 */
async function checkAlerts(env: Env): Promise<void> {
  if (env.ANALYTICS_SQL === undefined) return;
  try {
    const outcome = await runStrategyAlerts({
      sql: env.ANALYTICS_SQL,
      dataset: env.STRATEGY_METRICS_DATASET,
      config: { ...DEFAULT_ALERT_CONFIG, sandboxWorkersPerDay: sandboxWorkersPerDay(env) },
      // 不采集的环境（staging）回 null：落后与对账归 production 报。
      collection: () => env.ARCHIVE_COLLECTOR.getByName(ARCHIVE_COLLECTOR_NAME).health(Date.now()),
      webhook: env.FEISHU_REDLINE_WEBHOOK
        ? { url: env.FEISHU_REDLINE_WEBHOOK, secret: env.FEISHU_REDLINE_SECRET }
        : undefined,
      env: env.STRATEGY_METRICS_DATASET.replace(/^sigla_strategy_/, ""),
    });
    if (outcome.kind === "clear") return;
    console.warn(
      JSON.stringify({
        event: "strategy_alerts_breached",
        alerts: outcome.alerts.map((alert) => alert.kind),
        alerted: outcome.kind === "alerted",
      }),
    );
  } catch (error) {
    reportError(error);
    console.error(
      JSON.stringify({
        event: "strategy_alert_check_failed",
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

// Cloudflare 模块 Worker 契约：入口必须 default export（eslint 白名单第 7 条）。
// 外层由 `observeStrategy` 包裹（ADR-0317，SIG-56）：配了 `SENTRY_DSN` 才初始化 Sentry，否则原样走 handler。
export default observeStrategy({
  fetch: app.fetch,
  // 交易执行环境的 kill switch 事件（SIG-90）与它的死信队列（SIG-47：只留痕 + 告警）
  queue: (batch: MessageBatch, env: Env) =>
    isDeadLetterQueue(batch.queue)
      ? Promise.resolve(consumeExecutionDeadLetters(batch))
      : consumeExecutionStrategyEvents(batch, env),
  scheduled: (controller: ScheduledController, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(
      controller.cron === ALERT_CRON
        ? checkAlerts(env)
        : wakeArchiveCollector(env, controller.scheduledTime),
    );
  },
} satisfies ExportedHandler<Env>);
