/**
 * Sigla API 的 Hono 应用（ADR-0083 D1）。
 *
 * route 按**业务面**分模块（`routes/builder` · `routes/prediction`），不按技术分层；
 * 跨切件（CORS / 方法门 / 限流 / 会话门）是 Hono middleware，
 * **一次声明**、由各 route 模块按需组合。
 *
 * ADR-0070 的纯 dispatcher（`handleApiRequest(request, env, nowMs)`）随本 ADR **退役**：它是为「Vite dev
 * 中间件 + prod Worker 两个宿主共用路由」而生，`apps/server` 之后只剩一个宿主（`wrangler dev` 与
 * `wrangler deploy` 是同一个 workerd），前提消失 ⇒ 少一层间接，测试直接打 `app.request()`。
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { reportError } from "@sigla/observability/cloudflare";

import type { ServerEnv } from "./bindings";
import { json } from "./http";
import { clientVersionMiddleware } from "./middleware/clientVersion";
import { corsMiddleware } from "./middleware/cors";
import { requestIdMiddleware } from "./middleware/requestId";
import { builderRoutes } from "./routes/builder/builderRoutes";
import { marketRoutes } from "./routes/market/marketRoutes";
import { notificationRoutes } from "./routes/notifications/notificationRoutes";
import { opsAuthRoutes } from "./routes/ops/opsAuthRoutes";
import { opsRoutes } from "./routes/ops/opsRoutes";
import { opsSentryAlertRoutes } from "./routes/ops/opsSentryAlertRoutes";
import { pingRoutes } from "./routes/ping";
import { predictionRoutes } from "./routes/prediction/predictionRoutes";
import { cspReportRoutes } from "./routes/security/cspReport";
import { socialRoutes } from "./routes/social/dmRoutes";
import { userRoutes } from "./routes/users/userRoutes";
import { versionRoutes } from "./routes/version";

export interface ServerAppOptions {
  /**
   * 时钟注入（默认系统时钟）。纯 dispatcher 退役后，`Request × Env × now` 那条缝改由**建 app 时**注入：
   * 请求进来先把 `now()` 记进 context 变量，token 过期判定 / 限流窗口 / `createdAt` 全吃这一个值。
   * 🔴 门里绝不许偷读 `Date.now()`——那样对时间就不再可测。
   */
  readonly now?: () => number;
}

export function createServerApp(options: ServerAppOptions = {}): Hono<ServerEnv> {
  const now = options.now ?? (() => Date.now());
  const app = new Hono<ServerEnv>();

  // 请求 id = trace id（ADR-0317 §4），排在最前：其后任何一层抛错，onError 都拿得到 `requestId`；预检也带 `X-Request-Id`。
  app.use("*", requestIdMiddleware);

  app.use("/api/user/v1/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  // CORS 排在一切业务门之外（只让给上面两条不拦请求的打头件）：OPTIONS 预检必须抢在 methodGate（会把它判成 405）与限流之前短路掉。
  app.use("*", corsMiddleware);

  app.use("*", async (c, next) => {
    c.set("nowMs", now());
    await next();
  });

  // 最低客户端版本闸（ADR-0319 §6）：CORS 之后（预检先短路、426 带 ACAO 浏览器才读得到体）、一切业务门之前。豁免表见中间件文件。
  app.use("*", clientVersionMiddleware);

  app.route("/", versionRoutes);
  app.route("/api/ping/v1", pingRoutes);
  app.route("/api/csp-report/v1", cspReportRoutes);
  app.route("/api/builder/v1", builderRoutes);
  app.route("/api/prediction/v1", predictionRoutes);
  app.route("/api/market/v1", marketRoutes);
  app.route("/api/notifications/v1", notificationRoutes);
  app.route("/api/user/v1", userRoutes);
  app.route("/api/social/v1", socialRoutes);
  // Sentry 告警中继（SIG-60）：门是 Sentry webhook 签名、不是运营台会话，故挂在运营台路由之前（先命中先回，opsAccess 不跑）。
  app.route("/api/ops/v1/alerts", opsSentryAlertRoutes);
  // 运营台认证端点（ADR-0369，SIG-260）：登录前必须能打，故先于 opsRoutes 挂载；自带 `OPS_HOSTNAME` 门。
  app.route("/api/ops/v1/auth", opsAuthRoutes);
  // 运营台 API（ADR-0283 §2）：只在 `OPS_HOSTNAME` 上存在，公共 API 主机一律 404（门在 opsAccess 里）。
  app.route("/api/ops/v1", opsRoutes);

  // 未知路径一律 JSON 404（本服务只有 API 面；静态资源在 apps/web 那个 Worker，不在这里回落）。
  app.notFound(() => json({ error: "not found" }, 404));

  // 未接住的异常（ADR-0317 §5）：上报 Sentry，对外只回 trace id，不回异常消息（可能带内部细节）。
  // 子路由自带的 onError（如 users 的 `userErrorResponse`）先接，接不住的才到这里。
  app.onError((error, c) => {
    // 有意抛出的 HTTP 错误（401 / 413 / 503 …）照原样回，不当未接住的异常上报（同 Hono 默认处理）。
    // 带业务错误码的 `HTTPException`（contract-kit 挂载层的 `METHOD_NOT_ALLOWED` / `UNSUPPORTED_MEDIA_TYPE` /
    // `VALIDATION_ERROR`，以及路由主动抛的 `upstream unavailable` 之类）统一落成 `{ error: <code> }`；无 message 的照原样回。
    // eslint-disable-next-line wallet-error-shape/no-raw-wallet-error-shape -- HTTPException 的 message 是路由自己抛的封闭业务码，不是钱包错误
    if (error instanceof HTTPException && error.message !== "")
      // eslint-disable-next-line wallet-error-shape/no-raw-wallet-error-shape -- 同上
      return c.json({ error: error.message }, error.status);
    if (error instanceof HTTPException) return error.getResponse();
    reportError(error);
    return json({ error: "internal", requestId: c.get("requestId") }, 500);
  });

  return app;
}
