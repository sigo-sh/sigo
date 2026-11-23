import type { AllowanceGrant, AllowanceGrantKind } from "../../domain/allowanceGrant";
import type { AllowanceGrantRepository } from "../../domain/allowanceGrantRepository";
import type { BillingD1 } from "./d1.types";

type GrantRow = {
  grant_id: string;
  user_id: string;
  kind: AllowanceGrantKind;
  amount_usd: string;
  currency: "USD";
  starts_at: string;
  expires_at: string;
  created_at: string;
};

const COLUMNS = "grant_id, user_id, kind, amount_usd, currency, starts_at, expires_at, created_at";

/** {@link AllowanceGrantRepository} 的 D1 实现（BILLING_DB `allowance_grants`）。 */
export function createD1AllowanceGrantRepository(db: BillingD1): AllowanceGrantRepository {
  const find = async (userId: string, kind: AllowanceGrantKind) => {
    const row = await db
      .prepare(`SELECT ${COLUMNS} FROM allowance_grants WHERE user_id = ? AND kind = ?`)
      .bind(userId, kind)
      .first<GrantRow>();
    return row ? toGrant(row) : null;
  };
  return {
    find,
    async insertIfAbsent(grant) {
      const result = await db
        .prepare(
          `INSERT INTO allowance_grants (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT DO NOTHING`,
        )
        .bind(
          grant.grantId,
          grant.userId,
          grant.kind,
          grant.amountUsd,
          grant.currency,
          grant.startsAt,
          grant.expiresAt,
          grant.createdAt,
        )
        .run();
      if (result.meta.changes > 0) return { grant, created: true };
      const existing = await find(grant.userId, grant.kind);
      if (existing === null) throw new Error("allowance_grants: conflict without existing row");
      return { grant: existing, created: existing.grantId === grant.grantId };
    },
  };
}

function toGrant(row: GrantRow): AllowanceGrant {
  return {
    grantId: row.grant_id,
    userId: row.user_id,
    kind: row.kind,
    amountUsd: row.amount_usd,
    currency: row.currency,
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}
