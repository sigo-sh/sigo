import { Hono } from "hono";

import { quotaEndpoint } from "@sigla/bot/contract";
import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { BotEnv } from "../app";
import { open, ownerStub } from "./session";

/** `GET /quota` → 今日（UTC）检索 / 推送配额余量：`{ day, search, push }`，各 `{ perDay, used, remaining }`（SIGLA-1663）。 */
export const quotaRoute = new Hono<BotEnv>();

mountEndpoint(
  quotaRoute,
  quotaEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return stub.owner().quotaView(owner);
  },
  open,
);
