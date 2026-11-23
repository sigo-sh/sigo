import { isoTime } from "@sigla/do-sqlite";

import type {
  StarterGrantClaim,
  StarterGrantKind,
  StarterGrantReceipt,
} from "../../../../domain/entities/allowance";
import type { RepositoryContext } from "../context";

type ClaimRow = {
  kind: StarterGrantKind;
  request_id: string;
  grant_id: string | null;
  expires_at: string | null;
  next_attempt_at: string | null;
};

/**
 * `allowance_claims`（SIGLA-1947）：本 DO 对每种起步额度发放的领取状态。发放权威在 BILLING_DB，这里只记「已据回执建过桶」
 * 或「下次何时再试」，以及这次领取的幂等键 `request_id`。领到之后不再改。
 */
export class AllowanceClaimRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(kind: StarterGrantKind): StarterGrantClaim | null {
    const [row] = this.ctx.storage.sql
      .exec<ClaimRow>(
        `SELECT kind, request_id, grant_id, expires_at, next_attempt_at
         FROM bot_allowance_claims WHERE kind = ?`,
        kind,
      )
      .toArray();
    if (row === undefined) return null;
    if (row.grant_id !== null && row.expires_at !== null)
      return {
        kind: row.kind,
        requestId: row.request_id,
        grantId: row.grant_id,
        expiresAt: row.expires_at,
        nextAttemptAt: null,
      };
    if (row.next_attempt_at === null) throw new Error("allowance_claims: row without state");
    return {
      kind: row.kind,
      requestId: row.request_id,
      grantId: null,
      expiresAt: null,
      nextAttemptAt: row.next_attempt_at,
    };
  }

  /**
   * 发 RPC 之前：确保有一个幂等键（没有行就用 `newRequestId` 建一行待领取，下次重试时刻 = `retryAt`，即请求在途也算一次尝试），
   * 回这次要带的 `request_id`。
   */
  begin(kind: StarterGrantKind, newRequestId: string, retryAt: Date): string {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_allowance_claims (kind, request_id, grant_id, expires_at, next_attempt_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, ?)
       ON CONFLICT (kind) DO UPDATE SET next_attempt_at = excluded.next_attempt_at, updated_at = excluded.updated_at
       WHERE bot_allowance_claims.grant_id IS NULL`,
      kind,
      newRequestId,
      isoTime(retryAt),
      isoTime(this.ctx.now()),
    );
    const claim = this.get(kind);
    if (claim === null) throw new Error("allowance_claims: begin without row");
    return claim.requestId;
  }

  /** 记下领到的回执（之后不再改）。 */
  claimed(receipt: StarterGrantReceipt): void {
    this.ctx.storage.sql.exec(
      `UPDATE bot_allowance_claims SET grant_id = ?, expires_at = ?, next_attempt_at = NULL, updated_at = ?
       WHERE kind = ? AND grant_id IS NULL`,
      receipt.grantId,
      receipt.expiresAt,
      isoTime(this.ctx.now()),
      receipt.kind,
    );
  }
}
