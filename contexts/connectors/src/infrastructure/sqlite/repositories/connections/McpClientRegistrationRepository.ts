import { isoTime } from "@sigla/do-sqlite";

import type { RepositoryContext } from "../context";

/** `mcp_oauth_clients`（schema v57，SIGLA-2399）：DCR 注册结果按授权服务器 issuer 复用。 */
export class McpClientRegistrationRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(issuer: string): string | null {
    const [row] = this.ctx.storage.sql
      .exec<{ client_id: string }>(
        "SELECT client_id FROM conn_mcp_oauth_clients WHERE issuer = ?",
        issuer,
      )
      .toArray();
    return row?.client_id ?? null;
  }

  /** 同一 issuer 再注册（极少：库被清过）以新的为准。 */
  put(issuer: string, clientId: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO conn_mcp_oauth_clients (issuer, client_id, registered_at) VALUES (?, ?, ?)
       ON CONFLICT (issuer) DO UPDATE SET client_id = excluded.client_id, registered_at = excluded.registered_at`,
      issuer,
      clientId,
      isoTime(this.ctx.now()),
    );
  }
}
