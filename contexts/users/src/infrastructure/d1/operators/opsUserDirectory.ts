import type { OpsUserQuery } from "../../../domain/operators/opsUserQuery";
import type { UserD1Session } from "../d1.types";

/** 运营台看到的用户身份（含注销用户：运营要能定位）。 */
export interface OpsUserIdentity {
  readonly userId: string;
  readonly walletAddress: string;
  readonly displayName: string | null;
  readonly username: string | null;
  readonly createdAt: string;
  readonly deactivatedAt: string | null;
}

/** 名字字典的一项（显示名 + 当前用户名）。 */
export interface OpsUserName {
  readonly displayName: string | null;
  readonly username: string | null;
}

/** 运营台读 USER_DB 的用户身份与名字（ADR-0283，SIGLA-2344 / 2345 / 2347）：壳不直读 users 的表。 */
export interface OpsUserDirectory {
  /** 按查询词精确找一个用户。 */
  find(query: OpsUserQuery): Promise<OpsUserIdentity | null>;
  /** 一批 userId 的名字；查不到的 ID 不出现。一条语句（json_each），不按块分批。 */
  names(userIds: readonly string[]): Promise<Readonly<Record<string, OpsUserName>>>;
}

interface IdentityRow {
  readonly user_id: string;
  readonly wallet_address: string;
  readonly display_name: string | null;
  readonly username: string | null;
  readonly created_at: string;
  readonly deactivated_at: string | null;
}

const IDENTITY = `SELECT u.user_id, u.wallet_address, u.display_name, u.created_at, u.deactivated_at, n.username
  FROM users u LEFT JOIN username_registry n ON n.user_id = u.user_id AND n.held_until IS NULL`;

const WHERE: Record<OpsUserQuery["by"], string> = {
  address: "lower(u.wallet_address) = ?",
  userId: "lower(u.user_id) = ?",
  username: "lower(n.username) = ?",
};

export function createD1OpsUserDirectory(db: UserD1Session): OpsUserDirectory {
  return {
    async find(query) {
      const row = await db
        .prepare(`${IDENTITY} WHERE ${WHERE[query.by]} LIMIT 1`)
        .bind(query.value)
        .first<IdentityRow>();
      return row === null
        ? null
        : {
            userId: row.user_id,
            walletAddress: row.wallet_address,
            displayName: row.display_name,
            username: row.username,
            createdAt: row.created_at,
            deactivatedAt: row.deactivated_at,
          };
    },
    async names(userIds) {
      if (userIds.length === 0) return {};
      const { results } = await db
        .prepare(
          `SELECT u.user_id, u.display_name, n.username FROM users u
           LEFT JOIN username_registry n ON n.user_id = u.user_id AND n.held_until IS NULL
           WHERE u.user_id IN (SELECT value FROM json_each(?))`,
        )
        .bind(JSON.stringify(userIds))
        .all<{ user_id: string; display_name: string | null; username: string | null }>();
      return Object.fromEntries(
        results.map((row) => [
          row.user_id,
          { displayName: row.display_name, username: row.username },
        ]),
      );
    },
  };
}
