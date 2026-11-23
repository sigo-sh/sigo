import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import type { ExecutionEnv } from "../app";
import { methodGate } from "../http";
import type { ExecutionOwner } from "../owner/ExecutionOwner";
import { jsonBody, ownerOf, sessionGate } from "./session";

const ANSWER_FAILURE = {
  not_found: [404, "NOT_FOUND"],
  not_pending: [409, "NOT_PENDING"],
  phone_required: [403, "PHONE_REQUIRED"],
} as const;

/**
 * 交易审批结算（ADR-0320 §5 D2）：客户端会话直连执行环境答卡，会话每次经 server 实时复验（复验失败 401，不结算）。批准只认手机会话
 *（ADR-0306 §7 / ADR-0338），非手机批准回 403 `PHONE_REQUIRED`、卡不动；拒绝不限端。批准即同步执行那份已存的意图。结算后执行环境投
 * `approval.changed`，bot 据它推进投影、挂回执。
 */
export const approvalRoutes = new Hono<ExecutionEnv>()
  /** `POST /approvals/:approvalId/answer { approved }` → 200 `{ approval }`（投影形状）。 */
  .all("/approvals/:approvalId/answer", methodGate("POST"), sessionGate, async (c) => {
    const { owner, stub } = ownerOf(c);
    const body = await jsonBody(c);
    const approved =
      typeof body === "object" && body !== null
        ? (body as { approved?: unknown }).approved
        : undefined;
    if (typeof approved !== "boolean")
      throw new HTTPException(400, { message: "VALIDATION_ERROR" });
    // RPC stub 把投影里的 `unknown` 字段收窄成 never：这里按 DO 方法的声明类型读回
    const result = (await stub.answerApproval(
      owner,
      c.req.param("approvalId"),
      approved,
    )) as Awaited<ReturnType<ExecutionOwner["answerApproval"]>>;
    // 运营日志只记结局码（SIGLA-1646；不含意图内容）
    console.warn(
      JSON.stringify({
        event: "approval_answered",
        user_id: owner.userId,
        client: owner.client,
        outcome: typeof result === "string" ? result : result.status,
      }),
    );
    if (typeof result === "string") {
      const [status, error] = ANSWER_FAILURE[result];
      return c.json({ error }, status);
    }
    return c.json({ approval: result });
  });
