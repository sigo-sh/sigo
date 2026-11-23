import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import type { ExecutionEnv } from "../app";
import { methodGate } from "../http";
import { jsonBody, ownerOf, sessionGate } from "./session";

/**
 * Routine 交易授权（SIG-91，ADR-0320 §7）：Routine 的「允许自动下单」开关与预算住执行环境。开与调高是放宽，只在手机会话（判定在 DO 按会话
 * `client` 做，不信客户端自报）；关与调低三端都行（`/close`）。键是 bot 那边的 `routineId`。失败体恒 `{ error, … }`。
 */

const MAX_ID_LENGTH = 128;

function routineIdOf(value: string): string {
  if (value.length === 0 || value.length > MAX_ID_LENGTH)
    throw new HTTPException(400, { message: "VALIDATION_ERROR" });
  return value;
}

export const routineGrantRoutes = new Hono<ExecutionEnv>()
  /** `GET /routine-grants?ids=a,b` → `{ grants }`（没开的不在里面；`ids` 缺省 = 空）。 */
  .all("/routine-grants", methodGate("GET"), sessionGate, async (c) => {
    const { owner, stub } = ownerOf(c);
    const ids = (c.req.query("ids") ?? "")
      .split(",")
      .filter((id) => id !== "")
      .map(routineIdOf)
      .slice(0, 100);
    return c.json({ grants: await stub.routineGrantsOf(owner, ids) });
  })
  /** `PUT /routine-grants/:routineId { budgetUsd }` → 200 `{ grant }` | 403 `PHONE_REQUIRED`（非手机开 / 调高）| 422 `INVALID_BUDGET`。 */
  .all("/routine-grants/:routineId", methodGate("PUT"), sessionGate, async (c) => {
    const { owner, stub } = ownerOf(c);
    const result = await stub.setRoutineGrant(
      owner,
      routineIdOf(c.req.param("routineId")),
      await jsonBody(c),
    );
    if (result.ok) return c.json({ grant: result.grant });
    if (result.error === "phone_required") return c.json({ error: "PHONE_REQUIRED" }, 403);
    return c.json({ error: "INVALID_BUDGET", message: result.message }, 422);
  })
  /** `POST /routine-grants/:routineId/close` → 200 `{ closed }`（关自动下单，三端都行；本来就没开 `closed: false`）。 */
  .all("/routine-grants/:routineId/close", methodGate("POST"), sessionGate, async (c) => {
    const { owner, stub } = ownerOf(c);
    return c.json({
      closed: await stub.closeRoutineGrant(owner, routineIdOf(c.req.param("routineId"))),
    });
  });
