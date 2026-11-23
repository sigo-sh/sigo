import { Hono } from "hono";

import {
  deleteOwnerDataEndpoint,
  resumeOwnerEndpoint,
  stopOwnerEndpoint,
} from "@sigla/bot/contract";
import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { BotEnv } from "../app";
import { HttpError } from "../http";
import { capableEvenPaused, open, ownerStub } from "./session";

// 所有者状态（SIGLA-1664）：Bot 设置里的停用 / 恢复开关与「删除全部 Bot 数据」。
export const ownerRoutes = new Hono<BotEnv>();

/** 已停用则原样返回。 */
mountEndpoint(
  ownerRoutes,
  stopOwnerEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return { owner: await stub.owner().stopOwner(owner) };
  },
  open,
);

/** 开着的 Routine（跨 bot 合计）超上限 → 409 `{ error: "ACTIVE_ROUTINE_LIMIT", mustDisable }`。 */
mountEndpoint(
  ownerRoutes,
  resumeOwnerEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    const result = await stub.owner().resumeOwner(owner);
    if (!result.ok)
      throw new HttpError(409, "ACTIVE_ROUTINE_LIMIT", { mustDisable: result.mustDisable });
    return { owner: result.owner };
  },
  open,
);

/** 立即硬删全部 Bot 数据（二次确认在客户端）。只要会话有效即可——删自己的数据不受全局暂停限制。 */
mountEndpoint(
  ownerRoutes,
  deleteOwnerDataEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    await stub.owner().deleteAllData(owner);
    return undefined;
  },
  capableEvenPaused("deleteOwnerData"),
);
