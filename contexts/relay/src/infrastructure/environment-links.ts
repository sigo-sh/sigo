import { and, count, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { environmentLinks } from "./schema.ts";

export const MAX_ENVIRONMENTS = 32;

export type RelayDatabase = DrizzleD1Database<Record<string, unknown>>;

export type LinkResult = "linked" | "different_key" | "quota_reached";

/**
 * Registers an environment-to-account link. Quota check and insert happen in a single statement,
 * combined with rename and read-back in one D1 batch (implicit transaction) so concurrent registrations cannot exceed quota.
 * Re-registering an environment already linked to this account with the same key only updates the name and does not consume new quota.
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
  // An environment belongs to only one account and cannot be re-linked with a different key.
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

/** List environments linked to an account, ordered by link time. */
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

/** Look up a link by environment ID: owning account and registered environment public key. The Relay uses this to identify Companion's key and the browser's account. */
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

/** Unlink all EnvironmentLinks for an account (on account deletion). Existing TrustedDevices on the environment are not in the cloud and remain unaffected. */
export async function unlinkAccountEnvironments(
  db: RelayDatabase,
  accountId: string,
): Promise<void> {
  await db.delete(environmentLinks).where(eq(environmentLinks.accountId, accountId));
}

/** Whether the environment is still linked to this account. */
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
