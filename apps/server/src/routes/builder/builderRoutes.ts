/**
 * `/api/builder/v1/sign` —— Polymarket builder 密钥的每请求 HMAC 签名端点（ADR-0068）。
 *
 * 🔴 **请求/响应契约逐字节冻结**（ADR-0070 D6）：relayer 在校验它，重构 routing 可以、改 payload 不行。
 *
 * 防护顺序：**方法 → IP 限流 → 会话门（users 会话 Bearer）→ 调用方限流（CF binding）→ 密钥齐备 → 入参 → 签名白名单**。会话门排在密钥检查**之前**：
 * 匿名调用方连「服务端配没配密钥」都探不到，且签名逻辑一步都碰不到。顺序由中间件注册顺序表达。
 *
 * 白名单（`builderSignPolicy`，SIGLA-1398 包 C）：只对 SDK 实际会要求签名的 `{method, path}` 签名，
 * 其余 403；名单内 path 另校验 body 结构。凭据下发是 SDK 设计（四个头 zod 强制非空），要堵的是「任意 path」。
 *
 * 🔴 **本端点不得有任何依赖 `Origin` 的硬闸**（ADR-0083 D3）：原 `sameOriginOnly` 已随同源守卫整体退役
 * ——跨源之后它会把两壳全拦在门外，mobile 因此永远上不了 prediction 交易面。会话门是这里唯一的门，
 * 而它本来就是真防线（`Origin` 一行 curl 即可伪造）。
 */
import { Hono, type MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import { CRITICAL_SPANS } from "@sigla/observability";
import { BUILDER_API_BASE, builderSignEndpoint } from "@sigla/prediction/contract";

import type { ServerEnv } from "../../bindings";
import { builderSessionGate } from "../../middleware/builderSession";
import { criticalSpan } from "../../middleware/criticalSpan";
import { ipRateLimit } from "../../middleware/ipRateLimit";
import { userRateLimit } from "../../middleware/userRateLimit";
import { signBuilderRequest, type BuilderCredentials } from "./builderSigning";
import { checkBuilderSignRequest } from "./builderSignPolicy";

export const builderRoutes = new Hono<ServerEnv>();

/** 守卫只对 POST 生效：非 POST 探测不进 SLO span / 限流，直接落契约门的 405（顺序「方法 → span → 限流 → 会话 → 调用方限流」不变）。 */
function postOnly(guard: MiddlewareHandler<ServerEnv>): MiddlewareHandler<ServerEnv> {
  return (c, next) => (c.req.method === "POST" ? guard(c, next) : next());
}

// `trade.sign.builder`（SIG-60）：方法闸之后起，非 POST 探测不计入 SLO。
builderRoutes.use(
  "/sign",
  postOnly(criticalSpan(CRITICAL_SPANS.builderSign)),
  postOnly(ipRateLimit),
  postOnly(builderSessionGate),
  postOnly(userRateLimit("BUILDER_SIGN_LIMITER")),
);

mountEndpoint(
  builderRoutes,
  builderSignEndpoint,
  async (payload, c) => {
    const { POLY_BUILDER_API_KEY, POLY_BUILDER_SECRET, POLY_BUILDER_PASSPHRASE } = c.env;
    if (!POLY_BUILDER_API_KEY || !POLY_BUILDER_SECRET || !POLY_BUILDER_PASSPHRASE) {
      // 密钥没配 = 服务端配置错，不是调用方的错（别把它当 400 骗调用方以为是自己的问题）。
      throw new HTTPException(500, { message: "signing not configured" });
    }

    const verdict = checkBuilderSignRequest(payload);
    if (!verdict.ok) throw new HTTPException(verdict.status, { message: verdict.reason });

    const creds: BuilderCredentials = {
      apiKey: POLY_BUILDER_API_KEY,
      secret: POLY_BUILDER_SECRET,
      passphrase: POLY_BUILDER_PASSPHRASE,
    };
    // 签名用秒；时钟走注入的 `nowMs`（测试传固定值 ⇒ 签名可断言）。
    return signBuilderRequest(creds, payload, Math.floor(c.get("nowMs") / 1000));
  },
  { base: BUILDER_API_BASE },
);
