import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { modelAccessEndpoint, setModelAccessEndpoint } from "@sigla/bot/contract";
import { mountEndpoint } from "@sigla/contract-kit/hono";
import { SetModelAccessInputSchema } from "@sigla/model-access/server";

import type { BotEnv } from "../app";
import { domainInput } from "../http";
import { open, ownerStub } from "./session";

/**
 * `GET /model-access` → 模型接入方式 + 平台额度的已用比例、重置时刻与近 7 日每日额度已用比例（ADR-0239 §3 / §10）。不含美元数、
 * provider、模型 id。`PUT /model-access { mode }`（SIGLA-1948）：显式切换方式，回同一视图；凭证不动。没有凭证切 `byok` → 409
 * `NO_CREDENTIAL`。
 */
export const modelAccessRoute = new Hono<BotEnv>();

mountEndpoint(
  modelAccessRoute,
  modelAccessEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return stub.modelAccess().modelAccessView(owner);
  },
  open,
);

mountEndpoint(
  modelAccessRoute,
  setModelAccessEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const result = await stub
      .modelAccess()
      .selectModelAccess(owner, domainInput(SetModelAccessInputSchema, input));
    if (!result.ok) throw new HTTPException(409, { message: "NO_CREDENTIAL" });
    return result.view;
  },
  open,
);
