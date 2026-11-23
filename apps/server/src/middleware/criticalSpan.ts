/**
 * 服务端关键路径 span 中间件（ADR-0317 §6，SIG-60）：包住其后的整条中间件链与 handler，起止 = 请求进 → 响应出。
 * 失败定义只认 5xx（服务端配置缺失、我方异常）；4xx 是调用方的问题（会话 / 限流 / 入参 / 白名单），不算失败。
 */
import type { MiddlewareHandler } from "hono";

import {
  traceCriticalPath,
  VERDICT_OK,
  type CriticalSpanName,
  type SpanJudge,
} from "@sigla/observability";

import type { ServerEnv } from "../bindings";

const STATUS_JUDGE: SpanJudge<number> = {
  onResult: (status) => (status >= 500 ? { kind: "system", failure: "http_5xx" } : VERDICT_OK),
  onError: () => ({ kind: "system", failure: "internal" }),
};

export function criticalSpan(name: CriticalSpanName): MiddlewareHandler<ServerEnv> {
  return async (c, next) => {
    await traceCriticalPath(
      name,
      {},
      async () => {
        await next();
        return c.res.status;
      },
      STATUS_JUDGE,
    );
  };
}
