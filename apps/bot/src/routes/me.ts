import { Hono } from "hono";

import { meEndpoint } from "@sigla/bot/contract";
import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { BotEnv } from "../app";
import { ownerStub, sessionOnly } from "./session";

/**
 * `GET /me`：Bot tab 进入判定（「维护中」/ 可用）。可用时由所有者 DO 首次建 `owner` 行并刷新 `last_connected_at`；暂停时不碰 DO
 *（只验会话，暂停态要回给客户端渲染）。
 */
export const meRoute = new Hono<BotEnv>();

mountEndpoint(
  meRoute,
  meEndpoint,
  async (_input, c) => {
    if (c.get("access") === "paused") return { status: "paused" } as const;
    const { owner, stub } = ownerStub(c);
    return { status: "ok", owner: await stub.owner().checkIn(owner) } as const;
  },
  sessionOnly,
);
