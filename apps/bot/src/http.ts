import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";

import { reportError, requestIdFor } from "@sigla/observability/cloudflare";

import type { BotEnv } from "./app";

/**
 * 请求级 id = 当前 trace id（ADR-0317 §4，同 apps/server）：每个响应带 `X-Request-Id`，500 体带同一个 `requestId`，用户报障给的 id
 * 在 Sentry 里按 trace 直接搜得到。101 升级响应跳过（重建响应会丢 `webSocket`）。
 */
export const requestIdMiddleware: MiddlewareHandler<BotEnv> = async (c, next) => {
  const requestId = requestIdFor(c.req.header("sentry-trace"));
  c.set("requestId", requestId);
  await next();
  if (c.res.status !== 101) c.header("X-Request-Id", requestId);
};

/** 方法不符回 405（Hono 默认 404），与 apps/server 同契约。 */
export function methodGate(...methods: string[]): MiddlewareHandler<BotEnv> {
  return async (c, next) => {
    if (!methods.includes(c.req.method)) {
      c.header("Allow", methods.join(", "));
      throw new HTTPException(405, { message: "METHOD_NOT_ALLOWED" });
    }
    await next();
  };
}

/**
 * 契约只描述入参形状（ADR-0319 §4）；业务规则（长度、格式、互斥、区间）再按 domain 的请求 schema 判，不过 400 `VALIDATION_ERROR`。
 */
export function domainInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HTTPException(400, { message: "VALIDATION_ERROR" });
  return parsed.data;
}

/** 错误体除 `error` 外还带字段（`loosened`、`mustDisable`、`delegation`、`needsAuthorization`…）。 */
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

/** 全服务错误体恒 `{ error: string, …HttpError 的额外字段 }`。 */
export function errorResponse(error: Error, c: Context<BotEnv>): Response {
  if (error instanceof HTTPException) {
    if (error.status === 401) c.header("WWW-Authenticate", "Bearer");
    const extra = error instanceof HttpError ? error.extra : {};
    return c.json({ error: error.message, ...extra }, error.status);
  }
  // 只记异常类名：错误消息可能夹带用户内容（SIGLA-1646）。
  // 未接住的异常（ADR-0317 §5）：原错误交给 Sentry（出境前白名单脱敏），对外只回 trace id。
  console.error(JSON.stringify({ event: "bot_internal_error", name: error.name }));
  reportError(error);
  return c.json({ error: "INTERNAL_ERROR", requestId: c.get("requestId") }, 500);
}
