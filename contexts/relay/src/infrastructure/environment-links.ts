import { count, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { environmentLinks } from "./schema.js";

export const MAX_ENVIRONMENTS = 32;

export type RelayDatabase = DrizzleD1Database<Record<string, unknown>>;

export type LinkResult = "linked" | "different_key" | "quota_reached";

/**
 * 登记环境与账号的链接。配额判断与插入在同一条语句里完成，
 * 并和回读放进同一个 D1 batch（隐式事务），并发登记不会超配额。
 */
export async function linkEnvironment(
  db: RelayDatabase,
  input: { accountId: string; environmentId: string; publicKey: string },
  now = new Date(),
): Promise<LinkResult> {
  const { accountId, environmentId, publicKey } = input;
  const quota = db
    .select({ value: count() })
    .from(environmentLinks)
    .where(eq(environmentLinks.accountId, accountId));
  const [, rows] = await db.batch([
    db
      .insert(environmentLinks)
      .select(
        db
          .select({
            environmentId: sql`${environmentId}`.as("environment_id"),
            accountId: sql`${accountId}`.as("account_id"),
            publicKey: sql`${publicKey}`.as("public_key"),
            linkedAt: sql`${now.getTime()}`.as("linked_at"),
          })
          .from(sql`(select 1)`)
          .where(sql`(${quota}) < ${MAX_ENVIRONMENTS}`),
      )
      .onConflictDoNothing({ target: environmentLinks.environmentId }),
    db
      .select({
        accountId: environmentLinks.accountId,
        publicKey: environmentLinks.publicKey,
      })
      .from(environmentLinks)
      .where(eq(environmentLinks.environmentId, environmentId)),
  ]);
  const link = rows[0];
  if (!link) return "quota_reached";
  // 一个环境只属于一个账号，且不能换 key 重链。
  return link.accountId === accountId && link.publicKey === publicKey
    ? "linked"
    : "different_key";
}

export async function listEnvironmentLinks(
  db: RelayDatabase,
  accountId: string,
): Promise<string[]> {
  const rows = await db
    .select({ environmentId: environmentLinks.environmentId })
    .from(environmentLinks)
    .where(eq(environmentLinks.accountId, accountId))
    .orderBy(environmentLinks.linkedAt);
  return rows.map((row) => row.environmentId);
}
