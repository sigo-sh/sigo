import { isoTime } from "@sigla/do-sqlite";

import type { RepositoryContext } from "./context";

/** WS 升级 ticket 的最长寿命（SIGLA-1617）。 */
export const WS_TICKET_MAX_TTL_MS = 60_000;

/**
 * `ws_tickets`（SIGLA-1648 §1.10）：一次性 ticket，库里只存 SHA-256，原文只回给客户端。
 * 消费 = 单条 `DELETE … RETURNING`，即使两条 WS 升级并发也只有一条拿到。
 */
export class WsTicketRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 铸一张绑定 bot 的 ticket，返回原文。 */
  async issue(
    botId: string,
    ttlMs: number = WS_TICKET_MAX_TTL_MS,
    sessionId: string | null = null,
  ): Promise<string> {
    if (ttlMs <= 0 || ttlMs > WS_TICKET_MAX_TTL_MS) {
      throw new RangeError(`ticket ttl must be in (0, ${WS_TICKET_MAX_TTL_MS}] ms`);
    }
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    const ticket = base64Url(raw);
    const expiresAt = isoTime(new Date(this.ctx.now().getTime() + ttlMs));
    this.ctx.storage.sql.exec(
      "INSERT INTO bot_ws_tickets (ticket_hash, bot_id, expires_at, session_id) VALUES (?, ?, ?, ?)",
      await sha256Hex(ticket),
      botId,
      expiresAt,
      sessionId,
    );
    return ticket;
  }

  /** 原子消费：存在且未过期 → 返回绑定的 bot_id；否则 null。无论结果如何 ticket 都已作废。 */
  async consume(ticket: string): Promise<string | null> {
    return (await this.consumeWithSession(ticket))?.botId ?? null;
  }

  async consumeWithSession(
    ticket: string,
  ): Promise<{ botId: string; sessionId: string | null } | null> {
    const hash = await sha256Hex(ticket);
    const [row] = this.ctx.storage.sql
      .exec<{ bot_id: string; expires_at: string; session_id: string | null }>(
        "DELETE FROM bot_ws_tickets WHERE ticket_hash = ? RETURNING bot_id, expires_at, session_id",
        hash,
      )
      .toArray();
    if (!row) return null;
    return row.expires_at > isoTime(this.ctx.now())
      ? { botId: row.bot_id, sessionId: row.session_id }
      : null;
  }

  deleteExpired(): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM bot_ws_tickets WHERE expires_at <= ?",
      isoTime(this.ctx.now()),
    );
  }
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
