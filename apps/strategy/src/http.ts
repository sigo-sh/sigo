import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError, type z } from "zod";

import { reportError, requestIdFor } from "@sigla/observability/cloudflare";
import type { ScriptIssue, StructuredStrategyIssue } from "@sigla/strategy/server";

import type { StrategyEnv } from "./app";

/** 服务端生成的 UUID（脚本 / 版本 / 运行配置 / 回测）：只放行 UUID 形状，防路径注入；不合形状一律当「不存在」。 */
const ID_PATTERN = /^[0-9a-f-]{36}$/;

/**
 * 请求级 id = 当前 trace id（ADR-0317 §4，同 apps/server）：每个响应带 `X-Request-Id`，500 体带同一个 `requestId`，用户报障给的 id
 * 在 Sentry 里按 trace 直接搜得到。101 升级响应跳过（重建响应会丢 `webSocket`）。
 */
export const requestIdMiddleware: MiddlewareHandler<StrategyEnv> = async (c, next) => {
  const requestId = requestIdFor(c.req.header("sentry-trace"));
  c.set("requestId", requestId);
  await next();
  if (c.res.status !== 101) c.header("X-Request-Id", requestId);
};

/** 方法不符回 405（Hono 默认 404），与 apps/server / apps/bot 同契约。 */
export function methodGate(...methods: string[]): MiddlewareHandler<StrategyEnv> {
  return async (c, next) => {
    if (!methods.includes(c.req.method)) {
      c.header("Allow", methods.join(", "));
      throw new HTTPException(405, { message: "METHOD_NOT_ALLOWED" });
    }
    await next();
  };
}

/** 路径里的 id 只放行 UUID 形状（防路径注入）；不合形状一律当「不存在」。 */
export function requireId(id: string, notFound: string): string {
  if (!ID_PATTERN.test(id)) throw new HTTPException(404, { message: notFound });
  return id;
}

/**
 * 契约只描述入参形状（ADR-0319 §4）；业务规则（长度、格式、二选一、区间）再按 domain 的请求 schema 判，不过回 400 带第一条问题的
 * 路径与原因（给 AI 改参数用）。`root` 是问题落在顶层时的名字（`body` / `query`）。
 */
export function domainInput<T extends z.ZodType>(
  schema: T,
  input: unknown,
  root: "body" | "query" = "body",
): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error, root);
  return parsed.data;
}

function firstIssueOf(error: ZodError, root: string): string | undefined {
  const [issue] = error.issues;
  return issue === undefined ? undefined : `${issue.path.join(".") || root}: ${issue.message}`;
}

function validationError(error: ZodError, root: string): HTTPException {
  return new HTTPException(400, { message: "VALIDATION_ERROR", cause: firstIssueOf(error, root) });
}

/** 错误体除 `error` / `detail` 外还带字段（`issues`、`failure`、`recorded` / `actual`、`reasons` / `warnings`）。 */
export class HttpError extends HTTPException {
  readonly extra: Readonly<Record<string, unknown>>;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    extra: Readonly<Record<string, unknown>> = {},
  ) {
    super(status, { message: code });
    this.extra = extra;
  }
}

/** 契约入参没过（`mountEndpoint` 抛的 400，cause 是 ZodError）：同样带第一条问题，给 AI 改参数用。 */
function detailOf(cause: unknown): { readonly detail?: string } {
  if (typeof cause === "string") return { detail: cause };
  if (cause instanceof ZodError) {
    const [issue] = cause.issues;
    return issue === undefined
      ? {}
      : { detail: `${issue.path.join(".") || "request"}: ${issue.message}` };
  }
  return {};
}

/**
 * 全服务错误体恒 `{ error: string, detail?: string }`，`HttpError` 另带字段（保存版本校验不过的 `issues`、预热出错的 `failure`、
 * 实盘仓位偏差的 `recorded` / `actual`、实盘预检的 `reasons` / `warnings`）。
 */
export function errorResponse(error: Error, c: Context<StrategyEnv>): Response {
  if (error instanceof HTTPException) {
    if (error.status === 401) c.header("WWW-Authenticate", "Bearer");
    const extra = error instanceof HttpError ? error.extra : {};
    return c.json({ error: error.message, ...detailOf(error.cause), ...extra }, error.status);
  }
  // 只记异常类名：消息可能夹带脚本内容（spec §9：日志不记脚本）。
  // 未接住的异常（ADR-0317 §5）：原错误交给 Sentry（出境前白名单脱敏），对外只回 trace id。
  console.error(JSON.stringify({ event: "strategy_internal_error", name: error.name }));
  reportError(error);
  return c.json({ error: "INTERNAL_ERROR", requestId: c.get("requestId") }, 500);
}

/**
 * 版本内容没过校验（结构化定义或脚本静态校验）回 422：`issues` 是全部问题，`detail` 是第一条（给只看 detail 的调用方）。保存版本与
 * 「更新到新版观察点」共用（SIG-202）。
 */
export function invalidVersionContent(
  result:
    | { readonly error: "invalid_definition"; readonly issues: readonly StructuredStrategyIssue[] }
    | { readonly error: "invalid_script"; readonly issues: readonly ScriptIssue[] },
): never {
  if (result.error === "invalid_definition") {
    const [first] = result.issues;
    throw new HttpError(422, "INVALID_DEFINITION", {
      ...(first === undefined ? {} : { detail: first.message }),
      issues: result.issues,
    });
  }
  const [first] = result.issues;
  throw new HttpError(422, "INVALID_SCRIPT", {
    ...(first === undefined
      ? {}
      : { detail: `line ${first.line}, column ${first.column}: ${first.message}` }),
    issues: result.issues,
  });
}
