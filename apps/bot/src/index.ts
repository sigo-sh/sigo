/**
 * Sigla Bot Worker 入口（ADR-0188 §2.7）：独立于 apps/server 发版——Worker 发版会重启其名下全部 DO、
 * 断开全部 WebSocket，并入 BFF 则每次 BFF 发版都打断所有 bot 对话。
 *
 * 只放壳：DO 类装配 / 路由 / bindings；领域与应用在 `@sigla/bot/server`。与 server 经 service binding RPC 双向、各一个命名入口：
 * bot → server 验会话等（`SessionRpc`），server → bot 只推会话撤销（`SessionRevokeRpc`，ADR-0310）；`USER_DB` 只绑 server。strategy 的实盘部署直连交易执行环境（bot 的转发入口已随 SIG-90 删除），
 * bot 经 `EXECUTION` 提交写意图 / 开实盘提议；执行环境的事件经 Queue `EXECUTION_EVENTS` 回来（投影 / 续期推送）。
 */
import { reportError } from "@sigla/observability/cloudflare";

import type { BotApp } from "./app";
import type { Env } from "./bindings";
import { BotOwner as BotOwnerDurableObject } from "./owner/BotOwner";
import { readHlRedline, readProviderBalanceAlert } from "./platform/botConfig";
import { runComputerBudgetCheck } from "./platform/computerCircuit";
import { BOT_CRONS } from "./platform/crons";
import { runDesktopIncidentCheck } from "./platform/desktopIncidents";
import { runHostedBudgetCheck, runProviderBalanceCheck } from "./platform/hostedCircuit";
import { providerTransport } from "./platform/modelCredential";
import {
  observeBot,
  observeBotDurableObject,
  observeBotEntrypoint,
} from "./platform/observability";
import { runRedlineCheck, type FeishuWebhook } from "./platform/redline";
import { isWebhookHost } from "./platform/routineWebhook";
import {
  consumeExecutionDeadLetters,
  consumeExecutionEvents,
  isDeadLetterQueue,
} from "./routes/executionEvents";
import { SessionRevokeRpc as SessionRevokeRpcEntrypoint } from "./routes/sessionRevokeRpc";
import { handleWebhookRequest } from "./routes/webhook";

// 所有者 DO 经 Sentry 的 Agent 包裹（SIG-56）：DO 内发起的 RPC / 推送信封带得上 trace。
export const BotOwner = observeBotDurableObject(BotOwnerDurableObject);
// 同名类型：`wrangler types` 生成的 `DurableObjectNamespace<import("./index").BotOwner>` 要的是实例类型。
export type BotOwner = BotOwnerDurableObject;
// strategy → bot 的实盘写入口（SIGLA-2041）：apps/strategy 的 `BOT` service binding 指向这个命名入口。
// server → bot 的会话撤销推送入口（SIGLA-1906，ADR-0310）：apps/server 的 `BOT_SESSIONS` service binding 指向这个命名入口。
export const SessionRevokeRpc = observeBotEntrypoint(SessionRevokeRpcEntrypoint);
// 云电脑（SIGLA-2196）：按所有者 id 命名、挂容器的 DO。
export { BotComputer } from "./computer/BotComputer";
// Telegram 身份索引（SIGLA-2467，ADR-0306 §3）：按 `telegram:<from.id>` 命名，webhook 入站据此找到所有者 DO。
export { TelegramIdentity } from "./channel/TelegramIdentity";
// 云电脑出网 Worker 入口（SIGLA-2198）：不对外绑定，只经 `ctx.exports.ComputerEgress({ props })` 注册成容器的出网拦截。
export { ComputerEgress } from "./computer/ComputerEgress";
// 云电脑工作区备份网关（SIGLA-2199，`@cloudflare/sandbox` 的 DirectoryBackup）：同样不对外绑定，只经 `ctx.exports` 交给
// DirectoryBackup，容器每次备份 / 恢复只拿到一个对象的授权。
export { DirectoryBackupGateway } from "@cloudflare/sandbox";
// nightly eval（SIGLA-2017）：只有 staging 配置绑了它（`workflows`），生产产物里的这个类没有绑定、不会被调起。
export { NightlyEvalWorkflow } from "./eval/NightlyEvalWorkflow";
// nightly 召回段（SIGLA-2021）：同上只有 staging 绑了 `RECALL_EVAL`；类本身随 class migration 在两个 env 都登记，生产不被调起。
export { RecallEvalIndex } from "./eval/RecallEvalIndex";

/**
 * HTTP 路由表（Hono app + 全部端点描述符 / 路由模块）首个 HTTP 请求时才 import、才构建（SIG-228 跟进）：Worker 启动只求值
 * DO / 命名入口 / cron 要的模块，路由层的顶层开销挪到第一次请求里付（启动 CPU 有硬上限，请求 CPU 没这么紧）。
 * 动态 import 在单文件打包下是同一产物里的惰性初始化，不多一次网络往返。
 */
let appPromise: Promise<BotApp> | undefined;
function botApp() {
  appPromise ??= import("./app").then(({ createBotApp }) => createBotApp());
  return appPromise;
}

/** 运营告警通道：红线与托管熔断共用一个飞书机器人（secret 没录 = 只记日志）。 */
function opsWebhook(env: Env): FeishuWebhook | undefined {
  return env.FEISHU_REDLINE_WEBHOOK
    ? { url: env.FEISHU_REDLINE_WEBHOOK, secret: env.FEISHU_REDLINE_SECRET }
    : undefined;
}

function deploymentEnvName(env: Env): string {
  return env.BOT_METRICS_DATASET.replace(/^sigla_bot_/, "");
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}

/** cron 失败：日志只记错误类（消息可能带用户内容，SIGLA-1646）；原错误交给 Sentry（出境前白名单脱敏，ADR-0317 §5）。 */
function logCronFailure(event: string, error: unknown): void {
  console.error(JSON.stringify({ event, error: errorName(error) }));
  reportError(error);
}

/**
 * HL 红线 cron（每小时，SIGLA-1665）：查 AE、越线投飞书。运营日志只记结局与越线 colo 数（无用户信息）。
 * 没绑 Analytics SQL（本地）就跳过。
 */
async function checkHlRedlines(env: Env): Promise<void> {
  if (env.ANALYTICS_SQL === undefined) return;
  try {
    const outcome = await runRedlineCheck({
      sql: env.ANALYTICS_SQL,
      dataset: env.BOT_METRICS_DATASET,
      config: await readHlRedline(env.BOT_CONFIG),
      webhook: opsWebhook(env),
      env: deploymentEnvName(env),
    });
    if (outcome.kind === "clear") return;
    console.warn(
      JSON.stringify({
        event: "hl_redline_breached",
        breaches: outcome.breaches.map((breach) => `${breach.kind}:${breach.colo}`),
        alerted: outcome.alerted,
      }),
    );
  } catch (error) {
    logCronFailure("hl_redline_check_failed", error);
  }
}

/**
 * 托管熔断判定（每 5 分钟，SIGLA-1951，ADR-0239 §8）：当日托管总花费对平台日预算，整键写 KV `hostedCircuit`。没绑 Analytics
 * SQL（本地）就跳过——本地没有熔断标记 = 放行。
 */
async function checkHostedBudget(env: Env): Promise<void> {
  if (env.ANALYTICS_SQL === undefined) return;
  try {
    const outcome = await runHostedBudgetCheck({
      sql: env.ANALYTICS_SQL,
      dataset: env.BOT_METRICS_DATASET,
      kv: env.BOT_CONFIG,
      webhook: opsWebhook(env),
      env: deploymentEnvName(env),
      now: () => new Date(),
    });
    if (!outcome.changed) return;
    console.warn(
      JSON.stringify({
        event: outcome.state.paused ? "hosted_circuit_opened" : "hosted_circuit_closed",
        alerted: outcome.alerted,
      }),
    );
  } catch (error) {
    logCronFailure("hosted_budget_check_failed", error);
  }
}

/**
 * 云电脑熔断判定（每 5 分钟，SIGLA-2202，ADR-0255 §8）：当日云电脑总花费对平台日预算，整键写 KV `computerCircuit`。没绑 Analytics
 * SQL（本地）就跳过——本地没有熔断标记 = 放行。
 */
async function checkComputerBudget(env: Env): Promise<void> {
  if (env.ANALYTICS_SQL === undefined) return;
  try {
    const outcome = await runComputerBudgetCheck({
      sql: env.ANALYTICS_SQL,
      dataset: env.BOT_METRICS_DATASET,
      kv: env.BOT_CONFIG,
      webhook: opsWebhook(env),
      env: deploymentEnvName(env),
      now: () => new Date(),
    });
    if (!outcome.changed) return;
    console.warn(
      JSON.stringify({
        event: outcome.state.paused ? "computer_circuit_opened" : "computer_circuit_closed",
        alerted: outcome.alerted,
      }),
    );
  } catch (error) {
    logCronFailure("computer_budget_check_failed", error);
  }
}

/**
 * 桌面节点事故告警（每 5 分钟，SIGLA-2260，规格 §9）：查 AE 最近 15 分钟的 `incident` 类计数，任一 > 0 投飞书。
 * 没绑 Analytics SQL（本地）就跳过。
 */
async function checkDesktopIncidents(env: Env): Promise<void> {
  if (env.ANALYTICS_SQL === undefined) return;
  try {
    const outcome = await runDesktopIncidentCheck({
      sql: env.ANALYTICS_SQL,
      dataset: env.BOT_METRICS_DATASET,
      kv: env.BOT_CONFIG,
      webhook: opsWebhook(env),
      env: deploymentEnvName(env),
      now: () => new Date(),
    });
    if (outcome.incidents.length === 0) return;
    console.warn(
      JSON.stringify({
        event: "desktop_security_incident_reported",
        codes: outcome.incidents.map((incident) => incident.code),
        alerted: outcome.alerted,
      }),
    );
  } catch (error) {
    logCronFailure("desktop_incident_check_failed", error);
  }
}

/** provider 预付余额告警（每小时，SIGLA-1951）：低于阈值 / 查不到都投飞书。 */ async function checkProviderBalance(
  env: Env,
): Promise<void> {
  try {
    const outcome = await runProviderBalanceCheck({
      apiKey: () => env.HOSTED_DEEPSEEK_API_KEY.get(),
      transport: providerTransport(env),
      thresholds: await readProviderBalanceAlert(env.BOT_CONFIG),
      webhook: opsWebhook(env),
      env: deploymentEnvName(env),
    });
    if (outcome.kind === "ok") return;
    console.warn(
      JSON.stringify({
        event: outcome.kind === "low" ? "hosted_balance_low" : "hosted_balance_unknown",
        alerted: outcome.alerted,
      }),
    );
  } catch (error) {
    logCronFailure("hosted_balance_check_failed", error);
  }
}

// Cloudflare 模块 Worker 契约：入口必须 default export（eslint 白名单第 7 条）。
// 外层由 `observeBot` 包裹（ADR-0317，SIG-56）：配了 `SENTRY_DSN` 才初始化 Sentry，否则原样走 handler。
export default observeBot({
  // 按 Host 分流（ADR-0305 §2）：hooks 主机名只挂 Routine 入站 webhook（不挂 CORS / 会话 / WS），bot 主机名不挂 webhook 路由。
  fetch: (request: Request, env: Env, ctx: ExecutionContext) =>
    isWebhookHost(env, request.url)
      ? handleWebhookRequest(request, env)
      : botApp().then((app) => app.fetch(request, env, ctx)),
  // 交易执行环境的外发事件（ADR-0320 §5，SIG-88）与它的死信队列（SIG-47：只留痕 + 告警）。
  queue: (batch: MessageBatch, env: Env) =>
    isDeadLetterQueue(batch.queue)
      ? Promise.resolve(consumeExecutionDeadLetters(batch))
      : consumeExecutionEvents(batch, env),
  scheduled: (controller: ScheduledController, env: Env, ctx: ExecutionContext) => {
    if (controller.cron === BOT_CRONS.budget) {
      ctx.waitUntil(checkHostedBudget(env));
      ctx.waitUntil(checkComputerBudget(env));
      return;
    }
    if (controller.cron === BOT_CRONS.desktopIncident) {
      ctx.waitUntil(checkDesktopIncidents(env));
      return;
    }
    if (controller.cron === BOT_CRONS.hourly) {
      ctx.waitUntil(checkHlRedlines(env));
      ctx.waitUntil(checkProviderBalance(env));
    }
  },
} satisfies ExportedHandler<Env>);
