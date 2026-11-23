import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { reportError, requestIdFor } from "@sigla/observability/cloudflare";

import type { ExecutionEnv } from "./app";

/** 请求级 id = 当前 trace id（ADR-0317 §4，同 apps/server）：每个响应带 `X-Request-Id`，500 体带同一个 `requestId`。 */
export const requestIdMiddleware: MiddlewareHandler<ExecutionEnv> = async (c, next) => {
  const requestId = requestIdFor(c.req.header("sentry-trace"));
  c.set("requestId", requestId);
  await next();
  c.header("X-Request-Id", requestId);
};

/** 方法不符回 405（Hono 默认 404），与 apps/server / apps/bot 同契约。 */
export function methodGate(...methods: string[]): MiddlewareHandler<ExecutionEnv> {
  return async (c, next) => {
    if (!methods.includes(c.req.method)) {
      c.header("Allow", methods.join(", "));
      throw new HTTPException(405, { message: "METHOD_NOT_ALLOWED" });
    }
    await next();
  };
}

/** 带额外字段的错误（契约挂载的端点在 handler 里抛，`errorResponse` 把 `extra` 摊进错误体）。 */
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

/** 全服务错误体恒 `{ error }`（委托提交另带 `delegation` / `request` / `retryAt`，交易策略另带 `loosened` / `field`）。 */
export function errorResponse(error: Error, c: Context<ExecutionEnv>): Response {
  if (error instanceof HTTPException) {
    if (error.status === 401) c.header("WWW-Authenticate", "Bearer");
    const extra = error instanceof HttpError ? error.extra : {};
    return c.json({ error: error.message, ...extra }, error.status);
  }
  // 只记异常类名；原错误交给 Sentry（出境前白名单脱敏），对外只回 trace id（ADR-0317 §5）。
  console.error(JSON.stringify({ event: "execution_internal_error", name: error.name }));
  reportError(error);
  return c.json({ error: "INTERNAL_ERROR", requestId: c.get("requestId") }, 500);
}
