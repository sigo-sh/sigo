import { fromBlob, isoTime, toBlob } from "@sigla/do-sqlite";
import type { SealedApiKey } from "@sigla/shared-kernel/server";

import type { RepositoryContext } from "../context";

/**
 * `mcp_oauth_pending`（schema v60，SIGLA-2406）：新加 OAuth 自加 MCP 的授权草稿暂存的密封 URL。回调换到 token 后由调用方取走、删行；
 * 草稿被删时级联删掉。
 */
export interface PendingMcpOAuth {
  /** 预分配的连接 id（密封的 AAD 绑它）。 */
  readonly connectionId: string;
  readonly sealed: SealedApiKey;
  readonly origin: string;
  readonly host: string;
}

type Row = {
  connection_id: string;
  ciphertext: ArrayBuffer;
  nonce: ArrayBuffer;
  dek_wrapped: ArrayBuffer;
  kek_version: number;
  origin: string;
  host: string;
};

export class McpOAuthPendingRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  put(draftId: string, pending: PendingMcpOAuth): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO conn_mcp_oauth_pending (draft_id, connection_id, ciphertext, nonce, dek_wrapped, kek_version, origin, host,
         created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      draftId,
      pending.connectionId,
      toBlob(pending.sealed.keyCiphertext),
      toBlob(pending.sealed.keyNonce),
      toBlob(pending.sealed.dekWrapped),
      pending.sealed.kekVersion,
      pending.origin,
      pending.host,
      isoTime(this.ctx.now()),
    );
  }

  /** 取走（读完即删）：回调只消费一次。 */
  take(draftId: string): PendingMcpOAuth | null {
    const [row] = this.ctx.storage.sql
      .exec<Row>(
        `DELETE FROM conn_mcp_oauth_pending WHERE draft_id = ?
         RETURNING connection_id, ciphertext, nonce, dek_wrapped, kek_version, origin, host`,
        draftId,
      )
      .toArray();
    if (row === undefined) return null;
    return {
      connectionId: row.connection_id,
      sealed: {
        keyCiphertext: fromBlob(row.ciphertext),
        keyNonce: fromBlob(row.nonce),
        dekWrapped: fromBlob(row.dek_wrapped),
        kekVersion: row.kek_version,
      },
      origin: row.origin,
      host: row.host,
    };
  }
}
