import { and, count, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { environmentLinks } from "./schema.ts";

export const MAX_ENVIRONMENTS = 32;

export type RelayDatabase = DrizzleD1Database<Record<string, unknown>>;

export type LinkResult = "linked" | "different_key" | "quota_reached";

/**
 * 登记环境与账号的链接。配额判断与插入在同一条语句里完成，
 * 并和改名、回读放进同一个 D1 batch（隐式事务），并发登记不会超配额。
 * 已挂在本账号、同一 key 的环境重新登记只更新名字，不占新配额。
 */
export async function linkEnvironment(
  db: RelayDatabase,
  input: {
    accountId: string;
    environmentId: string;
    publicKey: string;
    name?: string;
    quota?: number;
  },
  now: Date = new Date(),
): Promise<LinkResult> {
  const { accountId, environmentId, publicKey, name = null, quota = MAX_ENVIRONMENTS } = input;
  const used = db
    .select({ value: count() })
    .from(environmentLinks)
    .where(eq(environmentLinks.accountId, accountId));
  const owned = and(
    eq(environmentLinks.environmentId, environmentId),
    eq(environmentLinks.accountId, accountId),
    eq(environmentLinks.publicKey, publicKey),
  );
  const [, , rows] = await db.batch([
    db.update(environmentLinks).set({ name }).where(owned),
    db
      .insert(environmentLinks)
      .select(
        db
          .select({
            environmentId: sql`${environmentId}`.as("environment_id"),
            accountId: sql`${accountId}`.as("account_id"),
            publicKey: sql`${publicKey}`.as("public_key"),
            name: sql`${name}`.as("name"),
            linkedAt: sql`${now.getTime()}`.as("linked_at"),
          })
          .from(sql`(select 1)`)
          .where(sql`(${used}) < ${quota}`),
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
  return link.accountId === accountId && link.publicKey === publicKey ? "linked" : "different_key";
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

export interface AccountEnvironment {
  environmentId: string;
  name: string | null;
  publicKey: string;
  linkedAt: Date;
}

/** 按账号列出已挂的环境，按挂上时间排序。 */
export function listAccountEnvironments(
  db: RelayDatabase,
  accountId: string,
): Promise<AccountEnvironment[]> {
  return db
    .select({
      environmentId: environmentLinks.environmentId,
      name: environmentLinks.name,
      publicKey: environmentLinks.publicKey,
      linkedAt: environmentLinks.linkedAt,
    })
    .from(environmentLinks)
    .where(eq(environmentLinks.accountId, accountId))
    .orderBy(environmentLinks.linkedAt);
}

/** 按环境 id 读链接：归属账号与登记的环境公钥。中继据此认 Companion 的密钥和浏览器的账号。 */
export async function findEnvironmentLink(
  db: RelayDatabase,
  environmentId: string,
): Promise<{ accountId: string; publicKey: string } | undefined> {
  const [row] = await db
    .select({ accountId: environmentLinks.accountId, publicKey: environmentLinks.publicKey })
    .from(environmentLinks)
    .where(eq(environmentLinks.environmentId, environmentId))
    .limit(1);
  return row;
}

/** 解除账号的全部 EnvironmentLink（删号时）。环境上已有的 TrustedDevice 不在云端，不受影响。 */
export async function unlinkAccountEnvironments(
  db: RelayDatabase,
  accountId: string,
): Promise<void> {
  await db.delete(environmentLinks).where(eq(environmentLinks.accountId, accountId));
}

/** 环境是否仍挂在这个账号上。 */
export async function isEnvironmentLinked(
  db: RelayDatabase,
  environmentId: string,
  accountId: string,
): Promise<boolean> {
  const rows = await db
    .select({ environmentId: environmentLinks.environmentId })
    .from(environmentLinks)
    .where(
      and(
        eq(environmentLinks.environmentId, environmentId),
        eq(environmentLinks.accountId, accountId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
