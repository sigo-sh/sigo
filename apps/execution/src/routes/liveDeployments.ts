import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import type { ExecutionEnv } from "../app";
import { methodGate } from "../http";
import { ownerOf, sessionGate } from "./session";

/**
 * 实盘部署名册（SIG-90，ADR-0320 §6）：开实盘的授权由手机上批 `live_deployment` 审批写入（`POST /approvals/:id/answer`），这里只管查看与撤销。
 * 撤销只认手机会话（同调松策略），撤销后该部署的写一律被拒（`deployment_not_granted`），strategy 照常按拒处理。
 */
export const liveDeploymentRoutes = new Hono<ExecutionEnv>()
  /** `GET /live-deployments` → `{ liveDeployments }`（授权中 + 运行中）。 */
  .all("/live-deployments", methodGate("GET"), sessionGate, async (c) => {
    const { owner, stub } = ownerOf(c);
    return c.json({ liveDeployments: await stub.liveDeployments(owner) });
  })
  /** `POST /live-deployments/:deploymentId/revoke` → 200 `{ liveDeployment }` | 403 `PHONE_REQUIRED` | 404 `NOT_FOUND`（没有 / 已退役）。 */
  .all("/live-deployments/:deploymentId/revoke", methodGate("POST"), sessionGate, async (c) => {
    const { owner, stub } = ownerOf(c);
    const result = await stub.revokeLiveDeployment(owner, c.req.param("deploymentId"));
    if (result === "phone_required") throw new HTTPException(403, { message: "PHONE_REQUIRED" });
    if (result === null) throw new HTTPException(404, { message: "NOT_FOUND" });
    return c.json({ liveDeployment: result });
  });
