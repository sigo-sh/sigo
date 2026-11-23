import { fromBlob, isoTime, toBlob } from "@sigla/do-sqlite";
import type { SealedApiKey } from "@sigla/shared-kernel/server";

import type { RepositoryContext } from "../context";

type SecretRow = {
  generation: number;
  secret_ciphertext: ArrayBuffer;
  secret_nonce: ArrayBuffer;
  dek_wrapped: ArrayBuffer;
  kek_version: number;
  expires_at: string | null;
};

/** 一份密封凭据 + 它的代际与 access token 到期时刻（非 secret）。 */
export interface StoredConnectionSecret {
  readonly sealed: SealedApiKey;
  readonly generation: number;
  readonly expiresAt: string | null;
}

/**
 * `connection_secrets`（SIGLA-2391，ADR-0289 §3 §6）。只存密文：明文只在 `ConnectorHttp` 发请求那一次解出。写入一律比对代际
 *（compare-and-swap）：刷新期间别的写已落库（DO 驱逐、交错 await）就不覆盖，调用方改读库里的新凭据。
 */
export class ConnectionSecretRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(connectionId: string): StoredConnectionSecret | null {
    const [row] = this.ctx.storage.sql
      .exec<SecretRow>(
        `SELECT generation, secret_ciphertext, secret_nonce, dek_wrapped, kek_version, expires_at
         FROM conn_connection_secrets WHERE connection_id = ?`,
        connectionId,
      )
      .toArray();
    if (row === undefined) return null;
    return {
      sealed: {
        keyCiphertext: fromBlob(row.secret_ciphertext),
        keyNonce: fromBlob(row.secret_nonce),
        dekWrapped: fromBlob(row.dek_wrapped),
        kekVersion: row.kek_version,
      },
      generation: row.generation,
      expiresAt: row.expires_at,
    };
  }

  /**
   * 写入新凭据：`expectedGeneration` = 读到时的代际（新连接 / 再授权覆盖传 null，无条件写、代际 +1）。代际对不上 → false，什么都不写。
   */
  put(
    connectionId: string,
    sealed: SealedApiKey,
    expiresAt: string | null,
    expectedGeneration: number | null,
  ): boolean {
    const at = isoTime(this.ctx.now());
    if (expectedGeneration === null) {
      this.ctx.storage.sql.exec(
        `INSERT INTO conn_connection_secrets
           (connection_id, generation, secret_ciphertext, secret_nonce, dek_wrapped, kek_version, expires_at, updated_at)
         VALUES (?, 1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (connection_id) DO UPDATE SET
           generation = conn_connection_secrets.generation + 1,
           secret_ciphertext = excluded.secret_ciphertext, secret_nonce = excluded.secret_nonce,
           dek_wrapped = excluded.dek_wrapped, kek_version = excluded.kek_version,
           expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
        connectionId,
        toBlob(sealed.keyCiphertext),
        toBlob(sealed.keyNonce),
        toBlob(sealed.dekWrapped),
        sealed.kekVersion,
        expiresAt,
        at,
      );
      return true;
    }
    const written = this.ctx.storage.sql.exec<{ generation: number }>(
      `UPDATE conn_connection_secrets SET
         generation = generation + 1, secret_ciphertext = ?, secret_nonce = ?, dek_wrapped = ?,
         kek_version = ?, expires_at = ?, updated_at = ?
       WHERE connection_id = ? AND generation = ?
       RETURNING generation`,
      toBlob(sealed.keyCiphertext),
      toBlob(sealed.keyNonce),
      toBlob(sealed.dekWrapped),
      sealed.kekVersion,
      expiresAt,
      at,
      connectionId,
      expectedGeneration,
    );
    return written.toArray().length > 0;
  }

  /** KEK 轮换的就地重包（同 `rewrapSealedKey`）：只换 DEK 的包裹，不动密文与代际，仍比对代际。 */
  rewrap(connectionId: string, sealed: SealedApiKey, generation: number): void {
    this.ctx.storage.sql.exec(
      `UPDATE conn_connection_secrets SET dek_wrapped = ?, kek_version = ?
       WHERE connection_id = ? AND generation = ?`,
      toBlob(sealed.dekWrapped),
      sealed.kekVersion,
      connectionId,
      generation,
    );
  }
}
