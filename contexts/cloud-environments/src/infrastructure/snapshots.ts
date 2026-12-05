import { and, eq } from "drizzle-orm";

import type { CloudEnvironmentsDatabase } from "./cloud-runtime-ledger.ts";
import { botPresenceSnapshots, botReadSnapshots } from "./schema.ts";

export interface StoredPresenceSnapshot {
  environmentId: string;
  accountId: string;
  snapshotSeq: number;
  keyId: string | null;
  ciphertext: string;
  updatedAt: number;
}

export interface StoredReadSnapshotMeta {
  environmentId: string;
  accountId: string;
  botId: string;
  snapshotSeq: number;
  r2Key: string;
  contentHash: string;
  byteLength: number;
  updatedAt: number;
}

export function readSnapshotR2Key(
  environmentId: string,
  botId: string,
  snapshotSeq: number,
): string {
  return `read-snapshots/${environmentId}/${botId}/seq-${snapshotSeq}.enc`;
}

export function readArchivePageR2Key(environmentId: string, botId: string, pageId: string): string {
  return `read-snapshots/${environmentId}/${botId}/archive/${pageId}.enc`;
}

export function migrationStageR2Key(accountId: string, migrationId: string): string {
  return `migrations/${accountId}/${migrationId}.enc`;
}

export function botMigrationSnapshotR2Key(environmentId: string, botId: string): string {
  return `migration-snapshots/${environmentId}/${botId}.enc`;
}

function readSnapshotRowId(environmentId: string, botId: string): string {
  return `${environmentId}:${botId}`;
}

/**
 * Persists an opaque environment-key-encrypted `BotPresenceSnapshot` in D1.
 * Rejects stale sequence numbers (`snapshotSeq <= existing.snapshotSeq`) to prevent replay.
 */
export async function putBotPresenceSnapshot(
  db: CloudEnvironmentsDatabase,
  input: {
    environmentId: string;
    accountId: string;
    snapshotSeq: number;
    keyId?: string;
    ciphertext: string;
    updatedAt: number;
  },
): Promise<
  { ok: true; snapshot: StoredPresenceSnapshot } | { ok: false; error: "stale_snapshot" }
> {
  const [existing] = await db
    .select()
    .from(botPresenceSnapshots)
    .where(eq(botPresenceSnapshots.environmentId, input.environmentId))
    .limit(1);
  if (existing && input.snapshotSeq <= existing.snapshotSeq) {
    return { ok: false, error: "stale_snapshot" };
  }

  const keyId = input.keyId ?? null;
  const updatedAtDate = new Date(input.updatedAt);

  if (existing) {
    const updated = await db
      .update(botPresenceSnapshots)
      .set({
        accountId: input.accountId,
        snapshotSeq: input.snapshotSeq,
        keyId,
        ciphertext: input.ciphertext,
        updatedAt: updatedAtDate,
      })
      .where(
        and(
          eq(botPresenceSnapshots.environmentId, input.environmentId),
          eq(botPresenceSnapshots.snapshotSeq, existing.snapshotSeq),
        ),
      )
      .returning();
    if (updated.length === 0) {
      return { ok: false, error: "stale_snapshot" };
    }
  } else {
    await db
      .insert(botPresenceSnapshots)
      .values({
        environmentId: input.environmentId,
        accountId: input.accountId,
        snapshotSeq: input.snapshotSeq,
        keyId,
        ciphertext: input.ciphertext,
        updatedAt: updatedAtDate,
      })
      .onConflictDoNothing({ target: botPresenceSnapshots.environmentId });
  }

  const current = await getBotPresenceSnapshot(db, input.environmentId);
  if (!current || current.snapshotSeq !== input.snapshotSeq) {
    return { ok: false, error: "stale_snapshot" };
  }
  return { ok: true, snapshot: current };
}

export async function getBotPresenceSnapshot(
  db: CloudEnvironmentsDatabase,
  environmentId: string,
): Promise<StoredPresenceSnapshot | undefined> {
  const [row] = await db
    .select()
    .from(botPresenceSnapshots)
    .where(eq(botPresenceSnapshots.environmentId, environmentId))
    .limit(1);
  if (!row) return;
  return {
    environmentId: row.environmentId,
    accountId: row.accountId,
    snapshotSeq: row.snapshotSeq,
    keyId: row.keyId,
    ciphertext: row.ciphertext,
    updatedAt: row.updatedAt.getTime(),
  };
}

/**
 * Records metadata for an encrypted Bot read snapshot stored in R2.
 * Returns the superseded R2 key (if any) so the caller can delete it after updating D1.
 */
export async function putBotReadSnapshotMeta(
  db: CloudEnvironmentsDatabase,
  input: {
    environmentId: string;
    accountId: string;
    botId: string;
    snapshotSeq: number;
    r2Key: string;
    contentHash: string;
    byteLength: number;
    updatedAt: number;
  },
): Promise<
  | { ok: true; snapshot: StoredReadSnapshotMeta; supersededR2Key: string | null }
  | { ok: false; error: "stale_snapshot" }
> {
  const id = readSnapshotRowId(input.environmentId, input.botId);
  const [existing] = await db
    .select()
    .from(botReadSnapshots)
    .where(eq(botReadSnapshots.id, id))
    .limit(1);
  if (existing && input.snapshotSeq <= existing.snapshotSeq) {
    return { ok: false, error: "stale_snapshot" };
  }

  const updatedAtDate = new Date(input.updatedAt);
  if (existing) {
    const updated = await db
      .update(botReadSnapshots)
      .set({
        accountId: input.accountId,
        snapshotSeq: input.snapshotSeq,
        r2Key: input.r2Key,
        contentHash: input.contentHash,
        byteLength: input.byteLength,
        updatedAt: updatedAtDate,
      })
      .where(
        and(eq(botReadSnapshots.id, id), eq(botReadSnapshots.snapshotSeq, existing.snapshotSeq)),
      )
      .returning();
    if (updated.length === 0) {
      return { ok: false, error: "stale_snapshot" };
    }
  } else {
    await db
      .insert(botReadSnapshots)
      .values({
        id,
        environmentId: input.environmentId,
        accountId: input.accountId,
        botId: input.botId,
        snapshotSeq: input.snapshotSeq,
        r2Key: input.r2Key,
        contentHash: input.contentHash,
        byteLength: input.byteLength,
        updatedAt: updatedAtDate,
      })
      .onConflictDoNothing({ target: botReadSnapshots.id });
  }

  const current = await getBotReadSnapshotMeta(db, input.environmentId, input.botId);
  if (!current || current.snapshotSeq !== input.snapshotSeq) {
    return { ok: false, error: "stale_snapshot" };
  }
  return {
    ok: true,
    snapshot: current,
    supersededR2Key: existing && existing.r2Key !== input.r2Key ? existing.r2Key : null,
  };
}

export async function getBotReadSnapshotMeta(
  db: CloudEnvironmentsDatabase,
  environmentId: string,
  botId: string,
): Promise<StoredReadSnapshotMeta | undefined> {
  const [row] = await db
    .select()
    .from(botReadSnapshots)
    .where(eq(botReadSnapshots.id, readSnapshotRowId(environmentId, botId)))
    .limit(1);
  if (!row) return;
  return {
    environmentId: row.environmentId,
    accountId: row.accountId,
    botId: row.botId,
    snapshotSeq: row.snapshotSeq,
    r2Key: row.r2Key,
    contentHash: row.contentHash,
    byteLength: row.byteLength,
    updatedAt: row.updatedAt.getTime(),
  };
}
