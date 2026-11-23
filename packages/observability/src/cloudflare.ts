/**
 * `@sigla/observability/cloudflare`：Worker（server / bot / strategy）的 Sentry 接线（ADR-0317）。
 * Worker 入口只经这里包裹，不直接碰 `@sentry/cloudflare`。
 *
 * 前置：wrangler `compatibility_flags` 含 `nodejs_compat`（SDK 的异步上下文用 `node:async_hooks`）。
 */
import {
  captureException,
  continueTrace,
  getActiveSpan,
  getClient,
  getCurrentScope,
  getTraceData,
  instrumentAgentWithSentry,
  instrumentDurableObjectWithSentry,
  startSpan,
  withScope,
  withSentry,
  type CloudflareOptions,
  type SeverityLevel,
} from "@sentry/cloudflare";

import { createSentryCriticalPathTracer, installCriticalPathTracer } from "./criticalPath";
import { buildSentryOptions, sentryRelease, type SentryEnvironment } from "./sentryOptions";
import {
  EMPTY_TRACE_CARRIER,
  traceCarrierOrEmpty,
  type RpcArity,
  type TraceCarrier,
  type WithTraceCarrier,
} from "./traceCarrier";

export interface WorkerSentryConfig {
  /** `SENTRY_DSN` wrangler secret。缺失 = 不初始化（该次调用直接走原 handler）。 */
  readonly dsn: string | undefined;
  readonly environment: SentryEnvironment;
  readonly release: string;
}

/** 三个 Worker 共有的 Sentry 相关 env：`SIGLA_ENV`（wrangler var）、`SENTRY_DSN`（secret）、`SIGLA_RELEASE`（发布管线注入）。 */
export interface SiglaWorkerEnv {
  readonly SIGLA_ENV?: string;
  readonly SENTRY_DSN?: string;
  readonly SIGLA_RELEASE?: string;
}

/** 部署环境 → Sentry environment（= 网络，ADR-0317 §1）：staging 连 testnet，production 连 mainnet，其余按本地。 */
export function sentryEnvironmentOf(siglaEnv: string | undefined): SentryEnvironment {
  switch (siglaEnv) {
    case "production":
      return "mainnet";
    case "staging":
      return "testnet";
    default:
      return "local";
  }
}

/** Worker env → DSN / environment / release；`version` 取该 Worker 的 package.json `version`。 */
export function workerSentryConfig(
  runtime: WorkerObservabilityOptions<never>["runtime"],
  version: string,
): (env: SiglaWorkerEnv) => WorkerSentryConfig {
  return (env) => ({
    dsn: env.SENTRY_DSN || undefined,
    environment: sentryEnvironmentOf(env.SIGLA_ENV),
    release: sentryRelease(runtime, version, env.SIGLA_RELEASE ?? "local"),
  });
}

export interface WorkerObservabilityOptions<E> {
  readonly runtime: "server" | "bot" | "strategy" | "execution";
  /** 从 Worker env 读出 DSN / environment / release；每次调用求值（env 只在请求时可得）。 */
  readonly config: (env: E) => WorkerSentryConfig;
  /** 测试注入假 transport。 */
  readonly transport?: CloudflareOptions["transport"];
  /**
   * 本 Worker 里经 `observeDurableObject` 包裹的 DO 的 binding 名：SDK 往这些 stub 的 RPC / fetch 带上当前 trace，DO 侧的
   * 包裹接续（Worker 内 DO 之间不走 TraceCarrier，ADR-0317 §4 / SIG-56）。只列包裹过的 DO——没包裹的 DO 收到的 RPC 末位会多出
   * SDK 的元数据参数。
   */
  readonly durableObjectBindings?: readonly string[];
}

/** 模块 Worker 的 handler 方法：`(event, env, ctx)`。 */
type HandlerMethod<E> = (event: never, env: E, ctx: never) => unknown;

const HANDLER_METHODS = ["fetch", "scheduled", "queue", "email", "tail"] as const;

export type WorkerHandler<E> = Partial<Record<(typeof HANDLER_METHODS)[number], HandlerMethod<E>>>;

/**
 * 包裹模块 Worker 的 default export：有 DSN 的调用走 `withSentry`（初始化、接续入站 trace、flush），
 * 没有 DSN 的调用原样走原 handler，并在本 isolate 首次时打一条 `{"event":"telemetry_disabled"}`。
 */
export function withObservability<E, H extends WorkerHandler<E>>(
  options: WorkerObservabilityOptions<E>,
  handler: H,
): H {
  // 关键路径 span（SIG-60）：未初始化的调用里 startSpan 是 no-op span，装上无害。
  installCriticalPathTracer(createSentryCriticalPathTracer(startSpan));
  // withSentry 会原地替换传入对象的方法：给它一份浅拷贝，原 handler 留给「未初始化」那条路。
  const traced = withSentry(sdkOptionsOf(options), { ...handler } as never) as WorkerHandler<E>;
  let disabledLogged = false;
  const wrapped: WorkerHandler<E> = {};
  for (const name of HANDLER_METHODS) {
    const original = handler[name];
    const instrumented = traced[name];
    if (!original || !instrumented) continue;
    wrapped[name] = (event: never, env: E, ctx: never) => {
      if (options.config(env).dsn) return instrumented(event, env, ctx);
      if (!disabledLogged) {
        disabledLogged = true;
        // eslint-disable-next-line no-console -- Worker 结构化日志用 info：遥测关闭是配置状态，不是告警
        console.info(JSON.stringify({ event: "telemetry_disabled", runtime: options.runtime }));
      }
      return original.call(handler, event, env, ctx);
    };
  }
  return { ...handler, ...wrapped };
}

function sdkOptionsOf<E>(options: WorkerObservabilityOptions<E>) {
  return (env: E): CloudflareOptions => {
    const config = options.config(env);
    return {
      ...buildSentryOptions(options.runtime, { ...config, dsn: config.dsn ?? "" }),
      ...(options.transport && { transport: options.transport }),
      ...(options.durableObjectBindings && {
        rpcTracePropagationBindings: [...options.durableObjectBindings],
      }),
    };
  };
}

/** `WorkerEntrypoint` 子类的构造签名（service binding 的命名入口）。 */
type EntrypointClass<E> = new (ctx: never, env: E) => object;

/**
 * 包裹命名 RPC 入口（`WorkerEntrypoint` 子类，ADR-0317 §4）：SDK 在每次 RPC 调用时初始化（同 isolate 复用 client）、
 * 捕获方法抛出的错误并在调用结束后 flush。trace 不靠 SDK 的自动注入接续——方法体用 `withRpcSpan(carrier, …)` 显式接。
 * DSN 缺失时 SDK 以空 DSN 初始化 = 不发送任何东西。
 */
export function observeEntrypoint<E, C extends EntrypointClass<E>>(
  options: WorkerObservabilityOptions<E>,
  entrypoint: C,
): C {
  return withSentry(sdkOptionsOf(options), entrypoint as never);
}

/** Durable Object 类的构造签名。 */
type DurableObjectClass<E> = new (ctx: never, env: E) => object;

/**
 * 包裹 Durable Object 类（ADR-0317，SIG-56）：配了 DSN 的实例走 SDK 的 DO 包裹——fetch / alarm / WebSocket / RPC 方法各开 span
 *（RPC 接续调用方经 `durableObjectBindings` 带来的 trace，alarm 开新 trace）、捕获错误、flush；DO 内发起的跨 Worker RPC 与 outbox
 * 信封因此拿得到 `currentTraceCarrier()`。没配 DSN 的实例原样构造（不初始化 SDK）。
 *
 * `flavor: "agent"` 给 `agents` SDK 的 Agent（BotOwner）：额外记 callable / 生命周期事件。
 */
export function observeDurableObject<E, C extends DurableObjectClass<E>>(
  options: WorkerObservabilityOptions<E>,
  durableObject: C,
  flavor: "durable_object" | "agent" = "durable_object",
): C {
  const instrument =
    flavor === "agent" ? instrumentAgentWithSentry : instrumentDurableObjectWithSentry;
  const instrumented = instrument(sdkOptionsOf(options) as never, durableObject as never) as C;
  return new Proxy(durableObject, {
    construct(target, args: [never, E], newTarget) {
      const traced = Boolean(options.config(args[1]).dsn);
      return Reflect.construct(traced ? instrumented : target, args, newTarget) as object;
    },
  });
}

/** `RpcTarget` 门面类的构造签名。 */
type RpcTargetClass = abstract new (...args: never[]) => object;

/** 已包裹过的门面类（同一个类只包一次）。 */
const instrumentedFacades = new WeakSet<RpcTargetClass>();

/** 门面实例建出来时所在的 SDK 上下文（client + 当时的 trace）。 */
const FACADE_TRACE = Symbol("sigla.facadeTrace");

interface FacadeTrace {
  readonly client: ReturnType<typeof getClient>;
  readonly carrier: TraceCarrier | null;
}

/**
 * 记下门面实例建出来时的 SDK 上下文（SIG-51）：DO 方法（`owner()`）在 SDK 的 DO 包裹里跑、回门面；调用方 pipelining 再调门面上的方法时，
 * DO 方法的 span 早已结束、SDK 的请求上下文也已退出。门面方法据这里记下的 client 与 trace 重新进上下文开 span（见 {@link instrumentRpcTarget}）。
 * 记在 symbol 键上：Workers RPC 不暴露实例自有属性。
 */
export function traceRpcTarget<T extends object>(facade: T): T {
  const client = getClient();
  if (client !== undefined) {
    (facade as Record<symbol, FacadeTrace>)[FACADE_TRACE] = {
      client,
      carrier: currentTraceCarrierOrNull(),
    };
  }
  return facade;
}

/**
 * 包裹 DO 的 `RpcTarget` 门面（SIG-51）：DO 的 RPC 面改成「每 context 一个方法回门面」后，SDK 的 DO 包裹只看得到门面级方法（`owner`），
 * 看不到门面上真正干活的操作。这里把门面原型上的每个方法换成同名包裹，开 `<facade>.<method>` span 再跑原方法：
 * - 调用时 SDK 上下文还在（同一次 DO 调用里直接用）→ 当前 trace 下开子 span；
 * - 已不在（调用方 pipelining 的后一跳）→ 用 {@link traceRpcTarget} 记下的 client 与 trace 重新进上下文，跑完 flush（不挡返回）；
 * - 都没有（没配 DSN）→ 原样跑。
 *
 * 改原型而不是套 Proxy：Workers RPC 只暴露原型上的方法，Proxy 包过的实例能不能被当 `RpcTarget` 传出去不受我们控制。模块加载期调一次；
 * 重复调用不重复包。
 */
export function instrumentRpcTarget(facade: string, target: RpcTargetClass): void {
  if (instrumentedFacades.has(target)) return;
  instrumentedFacades.add(target);
  const prototype = target.prototype as Record<string, unknown>;
  for (const method of Object.getOwnPropertyNames(prototype)) {
    if (method === "constructor") continue;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, method);
    const original = descriptor?.value as unknown;
    if (typeof original !== "function") continue;
    const name = `${facade}.${method}`;
    Object.defineProperty(prototype, method, {
      ...descriptor,
      value: function (this: Record<symbol, FacadeTrace | undefined>, ...args: unknown[]): unknown {
        const run = () =>
          startSpan({ name, op: "rpc.facade" }, () =>
            (original as (...a: unknown[]) => unknown).apply(this, args),
          );
        const captured = this[FACADE_TRACE];
        if (getClient() !== undefined || captured?.client === undefined) return run();
        const { client, carrier } = captured;
        return withScope((scope) => {
          scope.setClient(client);
          const result = continueTrace(
            { sentryTrace: carrier?.sentryTrace, baggage: carrier?.baggage },
            run,
          );
          // 不在 SDK 的请求包裹里：没人替我们 flush；不挡返回
          void Promise.resolve(result)
            .catch(() => undefined)
            .then(() => client.flush(2000));
          return result;
        });
      },
    });
  }
}

export interface ReportContext {
  /** 缺省 `error`。 */
  readonly level?: SeverityLevel;
  /** 只放枚举型低基数标签（种类 / 事件名），不放 id 与内容。 */
  readonly tags?: Readonly<Record<string, string>>;
}

/** 上报一个错误（未初始化时 SDK 自身 no-op）。 */
export function reportError(error: unknown, context: ReportContext = {}): void {
  captureException(error, {
    level: context.level ?? "error",
    ...(context.tags && { tags: { ...context.tags } }),
  });
}

/** 上报用的错误：消息只有事件名、topic 与错误类，不带载荷与原错误消息。 */
export class OutboxDeadLetter extends Error {
  override readonly name = "OutboxDeadLetter";
}

/**
 * outbox 行投递耗尽进死信（`drainOutbox` 的 `onDead`，ADR-0330 §2）：上报一条 error 事件，tag 只有事件名与错误类。
 * 只在当前 isolate 已有 Sentry client 时出境（DO 未经 Sentry 包裹时尽力而为）。
 */
export function reportDeadLetter(
  event: string,
  row: { readonly topic: string; readonly attempts: number; readonly errorClass: string },
): void {
  reportError(
    new OutboxDeadLetter(
      `${event} topic=${row.topic} attempts=${row.attempts} (${row.errorClass})`,
    ),
    { level: "error", tags: { event, errorClass: row.errorClass } },
  );
}

/** 当前 trace id（32 hex）；SDK 未初始化时返回 `undefined`，由调用方回落到入站头 / 新生成。 */
export function currentTraceId(): string | undefined {
  if (!getClient()) return undefined;
  return (
    getActiveSpan()?.spanContext().traceId ?? getCurrentScope().getPropagationContext().traceId
  );
}

/**
 * 调用方：取当前 trace 作为 RPC 末位参数（ADR-0317 §4）。未初始化、或当前没有活动 span（DO 的 alarm / WebSocket 等 Sentry
 * 没包裹的入口）时为空串，被调方照常开新 trace——不拿 isolate 级的默认传播上下文冒充，否则无关的调用会被串进同一个 trace。
 */
export function currentTraceCarrier(): TraceCarrier {
  if (!getClient() || !getActiveSpan()) return EMPTY_TRACE_CARRIER;
  const data = getTraceData();
  return { sentryTrace: data["sentry-trace"] ?? "", baggage: data.baggage ?? "" };
}

/** 生产方写 outbox 信封用（`OutboxEnvelope.trace`）：没有 trace 时为 null。 */
export function currentTraceCarrierOrNull(): TraceCarrier | null {
  const carrier = currentTraceCarrier();
  return carrier.sentryTrace ? carrier : null;
}

/**
 * 调用方适配：把 RPC 契约（`WithTraceCarrier<Port>`）的 service binding 还原成端口 `Port`，每次调用时在末位补上
 * `currentTraceCarrier()`。`arity` 是端口各方法的参数个数（`RpcArity<Port>`，tsc 核对）：调用方省略的可选参数补 `undefined`，
 * carrier 恒落在契约的末位。只暴露 `arity` 里列出的方法。
 */
export function tracedClient<Port extends object>(
  stub: WithTraceCarrier<Port>,
  arity: RpcArity<Port>,
): Port {
  const target = stub as unknown as Record<string, (...args: unknown[]) => unknown>;
  const client: Record<string, (...args: unknown[]) => unknown> = {};
  const counts: Readonly<Record<string, number>> = arity;
  for (const [name, count] of Object.entries(counts)) {
    client[name] = (...args: unknown[]) => {
      const positional = Array.from({ length: count }, (_, index) => args[index]);
      return target[name]!(...positional, currentTraceCarrier());
    };
  }
  return client as Port;
}

const SENTRY_TRACE = /^([0-9a-f]{32})-[0-9a-f]{16}(?:-[01])?$/;

/**
 * 请求级 id = 当前 trace id（ADR-0317 §4）：SDK 已初始化 → 当前 trace（已接续入站 `sentry-trace`）；未初始化 → 入站头里的
 * trace id；都没有 → 新生成 32 hex。各 Worker 的 `X-Request-Id` 中间件共用。
 */
export function requestIdFor(sentryTraceHeader: string | undefined): string {
  return (
    currentTraceId() ??
    (sentryTraceHeader ? SENTRY_TRACE.exec(sentryTraceHeader.trim())?.[1] : undefined) ??
    crypto.randomUUID().replaceAll("-", "")
  );
}

/**
 * 被调方：在调用方 trace 下开一个 RPC span 跑 `fn`。`carrier` 类型上必填，运行期仍可能缺（未升级的调用方不传）：
 * 缺失或形状不对时开新 trace，照常执行（{@link traceCarrierOrEmpty}）。
 */
export function withRpcSpan<T>(carrier: TraceCarrier, name: string, fn: () => T): T {
  const { sentryTrace, baggage } = traceCarrierOrEmpty(carrier);
  return continueTrace({ sentryTrace, baggage }, () => startSpan({ name, op: "rpc.server" }, fn));
}
