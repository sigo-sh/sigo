/**
 * apps/strategy 的 Sentry 接线（ADR-0317，SIG-56）：env → DSN / environment / release 的映射，Worker 入口与命名 RPC 入口的包裹。
 * 只经 `@sigla/observability/cloudflare` 门；本壳任何文件都不直接 import `@sentry/*`。
 */
import {
  observeDurableObject,
  observeEntrypoint,
  withObservability,
  workerSentryConfig,
  type WorkerHandler,
  type WorkerObservabilityOptions,
  type WorkerSentryConfig,
} from "@sigla/observability/cloudflare";

import type { Env } from "../bindings";

/** package.json 的 `version`；构建号部分取发布管线注入的 `SIGLA_RELEASE`。 */
const STRATEGY_VERSION = "1.0.0";

/** 部署环境 → Sentry environment（= 网络，ADR-0317 §1）：staging 连 testnet，production 连 mainnet；未知取值按本地。 */
export const strategySentryConfig: (env: Env) => WorkerSentryConfig = workerSentryConfig(
  "strategy",
  STRATEGY_VERSION,
);

type Transport = WorkerObservabilityOptions<Env>["transport"];

/** 经 `observeStrategyDurableObject` 包裹的 DO：SDK 往它们的 stub 带上当前 trace（SIG-56）。 */
const DURABLE_OBJECT_BINDINGS = ["STRATEGY_OWNER"];

function optionsOf(transport: Transport): WorkerObservabilityOptions<Env> {
  return {
    runtime: "strategy",
    config: strategySentryConfig,
    durableObjectBindings: DURABLE_OBJECT_BINDINGS,
    ...(transport && { transport }),
  };
}

/** 包裹 Worker default export：配了 `SENTRY_DSN` 才初始化。`transport` 只给接线测试注入假 transport。 */
export function observeStrategy<H extends WorkerHandler<Env>>(
  handler: H,
  transport?: Transport,
): H {
  return withObservability<Env, H>(optionsOf(transport), handler);
}

/** 包裹命名 RPC 入口：每次 RPC 调用初始化 SDK、捕获错误、调用后 flush（ADR-0317 §4）。 */
export function observeStrategyEntrypoint<C extends new (ctx: never, env: Env) => object>(
  entrypoint: C,
  transport?: Transport,
): C {
  return observeEntrypoint<Env, C>(optionsOf(transport), entrypoint);
}

/**
 * 包裹 Durable Object 类（SIG-56）：配了 DSN 时 fetch / alarm / RPC 方法有 span，DO 内发起的跨 Worker RPC 与推送 outbox 信封
 * 带得上 trace；没配 DSN 原样构造。
 */
export function observeStrategyDurableObject<C extends new (ctx: never, env: Env) => object>(
  durableObject: C,
  transport?: Transport,
): C {
  return observeDurableObject<Env, C>(optionsOf(transport), durableObject, "durable_object");
}
