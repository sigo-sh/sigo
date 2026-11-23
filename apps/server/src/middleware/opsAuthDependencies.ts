/**
 * 运营台认证用例的依赖装配（`opsAccess` 与 `opsAuthRoutes` 共用一份，SIG-258 review P2-11）：
 * 绑定 → 仓储 / 目录 / 凭据生成器 + 本请求时刻与 trace id。两处的 `requestId` 语义一致。
 */
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import { newUlid } from "@sigla/shared-kernel/server";
import {
  createD1OperatorDirectory,
  createD1OpsAuthRepository,
  userCredentials,
  type OpsAuthDependencies,
} from "@sigla/users/server";

import type { ServerEnv } from "../bindings";

export function opsAuthDependencies(c: Context<ServerEnv>): OpsAuthDependencies {
  const database = c.env.USER_DB;
  if (!database) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const session = database.withSession("first-primary");
  return {
    auth: createD1OpsAuthRepository(session),
    directory: createD1OperatorDirectory(session),
    credentials: userCredentials,
    now: new Date(c.get("nowMs")).toISOString(),
    requestId: c.get("requestId") ?? newUlid(),
  };
}
