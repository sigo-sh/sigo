/** 运营台路由的共用件（SIGLA-2310）：调用方、目录用例依赖、错误映射。 */
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { newUlid } from "@sigla/shared-kernel/server";
import {
  createD1OperatorDirectory,
  OperatorError,
  type OperatorActor,
  type OperatorDirectoryDependencies,
  type OperatorErrorCode,
} from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { userErrorResponse } from "../users/userHttp";

/** 写动作的必填备注 / 原因（ADR-0283 §7：进 `ops_audit.reason`）：所有运营写动作共用这一份。 */
export const opsNoteSchema = z.string().trim().min(1).max(500);

/** `opsAccess` 之后才挂的路由用：缺调用方 = 中间件漏挂，属编程错误。 */
export function opsActor(c: Context<ServerEnv>): OperatorActor {
  const operator = c.get("operator");
  if (operator === undefined) throw new Error("opsAccess middleware missing");
  return operator;
}

export function opsDirectory(c: Context<ServerEnv>): OperatorDirectoryDependencies {
  const database = c.env.USER_DB;
  if (!database) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return {
    directory: createD1OperatorDirectory(database.withSession("first-primary")),
    randomId: () => newUlid(),
    now: new Date(c.get("nowMs")).toISOString(),
  };
}

export function socialDatabase(c: Context<ServerEnv>) {
  if (!c.env.SOCIAL_DB) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return c.env.SOCIAL_DB.withSession("first-primary");
}

const OPERATOR_ERROR_STATUS: Record<OperatorErrorCode, 403 | 404 | 409> = {
  OPERATOR_FORBIDDEN: 403,
  OPERATOR_NOT_FOUND: 404,
  OPERATOR_EMAIL_TAKEN: 409,
  OPERATOR_SELF_CHANGE: 409,
  OPERATOR_LAST_ACCESS_ADMIN: 409,
  OPERATOR_ACCOUNT_TAKEN: 409,
  OPERATOR_ACCOUNT_BOUND: 409,
  OPERATOR_ACCOUNT_NOT_BOUND: 409,
};

export function opsErrorResponse(error: Error, c: Context<ServerEnv>): Response {
  if (error instanceof OperatorError)
    return c.json({ error: error.code }, OPERATOR_ERROR_STATUS[error.code]);
  return userErrorResponse(error, c);
}
