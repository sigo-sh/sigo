import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { openWsTicket } from "@sigla/bot/server";
import { openDesktopNodeToken } from "@sigla/execution-target/server";

import type { BotEnv } from "../../app";
import { methodGate } from "../../http";
import { WS_TICKET_HEADER } from "../../owner/BotRouter";
import { readBotAccess } from "../../platform/botConfig";
import { readDesktopNodeKey, readWsTicketKey } from "../../platform/modelCredential";
import { requireOpen } from "../session";

/**
 * WS 升级（豁免契约挂载：101 升级响应不是 JSON 端点；握手路径与帧形状在 `@sigla/bot/contract` 的 socket 描述符）。
 * 客户端拿到的 ticket = `<user_id>.<原文>.<mac>`（`@sigla/bot/server` 的 `wsTicketSeal`）：WS 升级不带 Bearer，Worker 先验 MAC 再靠前缀
 * 路由到所有者 DO——伪造前缀到不了 `getByName`。DO 里只存原文的 SHA-256，原子消费。
 */
export const wsRoute = new Hono<BotEnv>()
  /**
   * `GET /ws?bot=&ticket=`：长 token 永不进 URL。Worker 验 ticket MAC、复核 paused（签发后可能已暂停），
   * 再把原文 ticket 交给所有者 DO 的 BotRouter 原子消费并核 bot 归属。
   * `GET /ws?node=&ticket=`（SIGLA-2245）：桌面节点连接，ticket 是节点签名换来的一次性票，MAC 用节点专用 key。
   */
  .all("/ws", methodGate("GET"), async (c) => {
    if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
      throw new HTTPException(426, { message: "UPGRADE_REQUIRED" });
    }
    const url = new URL(c.req.url);
    const bot = url.searchParams.get("bot");
    const node = url.searchParams.get("node");
    const ticket = url.searchParams.get("ticket") ?? "";
    // 🔒 MAC 先于 getByName：伪造前缀不能让 Worker 为任意名字实例化 DO。
    const opened = node
      ? await openDesktopNodeToken(await readDesktopNodeKey(c.env), ticket)
      : bot
        ? await openWsTicket(await readWsTicketKey(c.env), ticket)
        : null;
    if (opened === null) throw new HTTPException(401, { message: "TICKET_INVALID" });
    const { userId, raw } = opened;
    requireOpen(await readBotAccess(c.env.BOT_CONFIG));
    // ticket 原文改走内部头交给 DO，不留在连接 URI（URI 随休眠 attachment 持久化）。
    url.searchParams.delete("ticket");
    const upstream = new Request(url, c.req.raw);
    upstream.headers.set(WS_TICKET_HEADER, raw);
    return c.env.BOT_OWNER.getByName(userId).fetch(upstream);
  });
