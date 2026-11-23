import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { wsTicketEndpoint } from "@sigla/bot/contract";
import { sealWsTicket } from "@sigla/bot/server";
import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { BotEnv } from "../app";
import { domainInput } from "../http";
import { readWsTicketKey } from "../platform/modelCredential";
import { capable, ownerStub } from "./session";

// 客户端拿到的 ticket = `<user_id>.<原文>.<mac>`（`@sigla/bot/server` 的 `wsTicketSeal`）：WS 升级不带 Bearer，Worker 先验
// MAC 再靠前缀路由到所有者 DO——伪造前缀到不了 `getByName`。DO 里只存原文的 SHA-256，原子消费。

const TicketRequestSchema = z.strictObject({ bot: z.string().min(1).max(64) });

export const connectionRoutes = new Hono<BotEnv>();

/** `POST /ws-ticket { bot }` → 201 `{ ticket }`：所有者 DO 铸一次性 ticket（≤ 60 s、绑 user_id + bot）。 */
mountEndpoint(
  connectionRoutes,
  wsTicketEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const { bot } = domainInput(TicketRequestSchema, input);
    const ticket = await stub.threads().issueWsTicket(owner, bot);
    if (ticket === null) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    return { ticket: await sealWsTicket(await readWsTicketKey(c.env), owner.userId, ticket) };
  },
  capable("chat"),
);
