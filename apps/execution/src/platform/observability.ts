/**
 * apps/execution 的 Sentry 接线（ADR-0317）：env → DSN / environment / release 的映射，Worker 入口、命名 RPC 入口与 DO 的包裹。
 * 只经 `@sigla/observability/cloudflare` 门；本壳任何文件都不直接 import `@sentry/*`。
 */
import {
  observeDurableObject,
  observeEntrypoint,
  withObservability,
  workerSentryConfig,
  type WorkerHandler,
  type WorkerObservabilityOptions,
} from "@sigla/observability/cloudflare";

import type { Env } from "../bindings";

/** package.json 的 `version`；构建号部分取发布管线注入的 `SIGLA_RELEASE`。 */
const EXECUTION_VERSION = "1.0.0";

type Transport = WorkerObservabilityOptions<Env>["transport"];

function optionsOf(transport: Transport): WorkerObservabilityOptions<Env> {
  return {
    runtime: "execution",
    config: workerSentryConfig("execution", EXECUTION_VERSION),
    durableObjectBindings: ["EXECUTION_OWNER"],
    ...(transport && { transport }),
  };
}

export function observeExecution<H extends WorkerHandler<Env>>(
  handler: H,
  transport?: Transport,
): H {
  return withObservability<Env, H>(optionsOf(transport), handler);
}

export function observeExecutionEntrypoint<C extends new (ctx: never, env: Env) => object>(
  entrypoint: C,
  transport?: Transport,
): C {
  return observeEntrypoint<Env, C>(optionsOf(transport), entrypoint);
}

export function observeExecutionDurableObject<C extends new (ctx: never, env: Env) => object>(
  durableObject: C,
  transport?: Transport,
): C {
  return observeDurableObject<Env, C>(optionsOf(transport), durableObject, "durable_object");
}
