import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { BOT_API_BASE } from "@sigla/bot/contract";
import type { BotAccess } from "@sigla/bot/server";

import type { Env } from "./bindings";
import { clientVersionMiddleware } from "./clientVersion";
import { corsMiddleware } from "./cors";
import { errorResponse, requestIdMiddleware } from "./http";
import type { OwnerIdentity } from "./owner/kernel/OwnerKernel";
import { botRoutes } from "./routes/bots";
import { computerRoutes } from "./routes/computer";
import { connectionRoutes } from "./routes/connection";
import { connectionsRoutes } from "./routes/connections";
import { credentialRoutes } from "./routes/credential";
import { desktopNodeRoutes } from "./routes/desktopNodes";
import { meRoute } from "./routes/me";
import { modelAccessRoute } from "./routes/modelAccess";
import { ownerRoutes } from "./routes/owner";
import { profileRoutes } from "./routes/profile";
import { quotaRoute } from "./routes/quota";
import { skillRoutes } from "./routes/skills";
import { archiveProbeRoute } from "./routes/uncontracted/archiveProbe";
import { artifactRoutes } from "./routes/uncontracted/artifacts";
import { computerAdminRoute } from "./routes/uncontracted/computerAdmin";
import { connectRoutes } from "./routes/uncontracted/connect";
import { drivePickerRoutes } from "./routes/uncontracted/drivePicker";
import { skillExportRoutes } from "./routes/uncontracted/skillExports";
import { telegramRoutes } from "./routes/uncontracted/telegram";
import { uploadRoutes } from "./routes/uncontracted/uploads";
import { wsRoute } from "./routes/uncontracted/ws";
import { usageRoute } from "./routes/usage";
import { versionRoute } from "./routes/version";

export interface BotEnv {
  Bindings: Env;
  Variables: {
    /** 本请求的 trace id（32 hex，ADR-0317 §4）：响应头 `X-Request-Id` 与 500 体的 `requestId`。 */
    requestId: string;
    /** sessionGate 通过后写入：会话所属所有者。 */
    owner: OwnerIdentity;
    /** sessionGate 读 KV 得到的入口放行结论。 */
    access: BotAccess;
  };
}

/**
 * 版本化的客户端路由（ADR-0319 §3）：全部挂在 `BOT_API_BASE`（`/v1`）下，含 WS、OAuth 回调、Drive Picker 页与 Telegram webhook。
 * JSON 端点一律由 `@sigla/bot/contract` 的描述符 `mountEndpoint` 挂载（SIG-228）；不走契约的（第三方回调、Picker 页、字节上传下载、
 * WS 升级、内部运维入口）集中在 `routes/uncontracted/`（`scripts/arch-contract-door.mjs` 的豁免）。破坏性改动开 `/v2` 并存，不改这一份。
 */
function createV1Routes() {
  return (
    new Hono<BotEnv>()
      .route("/", meRoute)
      .route("/", connectionRoutes)
      .route("/", wsRoute)
      .route("/", credentialRoutes)
      .route("/", modelAccessRoute)
      .route("/", botRoutes)
      .route("/", connectionsRoutes)
      .route("/", connectRoutes)
      .route("/", drivePickerRoutes)
      .route("/", telegramRoutes)
      .route("/", computerRoutes)
      .route("/", computerAdminRoute)
      .route("/", desktopNodeRoutes)
      .route("/", artifactRoutes)
      .route("/", uploadRoutes)
      .route("/", profileRoutes)
      // 导出（字节下载）先于 `/skills/:skillId` 的契约挂载
      .route("/", skillExportRoutes)
      .route("/", skillRoutes)
      .route("/", quotaRoute)
      .route("/", usageRoute)
      .route("/", ownerRoutes)
      .route("/", archiveProbeRoute)
  );
}

/** composition root：服务 mobile 原生客户端，以及白名单 origin 的浏览器 / 桌面渲染进程（CORS 见 `cors.ts`）。`/version` 是唯一不带版本的路由。 */
/** 组装好的 Hono app（入口按类型引用它，运行时惰性 import，见 index.ts）。 */
export type BotApp = ReturnType<typeof createBotApp>;

export function createBotApp() {
  return (
    new Hono<BotEnv>()
      .use("*", requestIdMiddleware)
      .use("*", corsMiddleware)
      // 最低客户端版本闸（ADR-0319 §6）：CORS 之后（预检先短路、426 带 ACAO）、路由之前；WS 握手凭查询参数 `sigla_app`。
      .use("*", clientVersionMiddleware)
      .route(BOT_API_BASE, createV1Routes())
      .route("/", versionRoute)
      .notFound(() => {
        throw new HTTPException(404, { message: "NOT_FOUND" });
      })
      .onError(errorResponse)
  );
}
