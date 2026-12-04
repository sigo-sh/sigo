import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  ENVIRONMENT_LINK_STATUS_PATH,
  environmentLinkStatusSchema,
  type EnvironmentLinkStatusRequest,
} from "@sigo/relay/contract";

import { loadEnvironmentId } from "./environment-identity.ts";

// Account link stored locally on the Environment (written by `sigo login`). When the Account is deleted or unlinked,
// the cloud removes the EnvironmentLink; once the Environment observes this, it records "unlinked" locally.
// Trusted devices remain stored locally on the Environment and are left untouched by the cloud for the user to revoke.

export interface AccountLink {
  /** Sigo Service origin this Environment is linked to. */
  service: string;
  accountId: string;
  linkedAt: Date;
  /** Timestamp when the Service reported the link removed; omitted while still linked. */
  unlinkedAt?: Date;
}

export type AccountLinkState =
  | { kind: "not_linked" }
  | { kind: "linked"; link: AccountLink }
  | { kind: "unlinked"; link: AccountLink & { unlinkedAt: Date } }
  /** Service is temporarily unreachable or returned an invalid response; status cannot be confirmed. */
  | { kind: "unknown"; link: AccountLink };

function openLinkDatabase(directory: string): DatabaseSync {
  const database = new DatabaseSync(join(directory, "environment.sqlite"));
  database.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS account_link (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      service TEXT NOT NULL, account_id TEXT NOT NULL, linked_at INTEGER NOT NULL,
      unlinked_at INTEGER
    );
  `);
  // Tables created in SIGO-37 lack unlinked_at: add the column and treat existing links as still linked.
  const columns = database.prepare("PRAGMA table_info(account_link)").all();
  if (!columns.some((column) => column.name === "unlinked_at"))
    database.exec("ALTER TABLE account_link ADD COLUMN unlinked_at INTEGER");
  return database;
}

/** Record the link after a successful `sigo login`; re-logging in clears any prior unlinked state. */
export function saveAccountLink(
  directory: string,
  link: { service: string; accountId: string },
): void {
  const database = openLinkDatabase(directory);
  try {
    database
      .prepare("INSERT OR REPLACE INTO account_link VALUES (1, ?, ?, ?, NULL)")
      .run(link.service, link.accountId, Date.now());
  } finally {
    database.close();
  }
}

function markUnlinked(directory: string, now: Date): void {
  const database = openLinkDatabase(directory);
  try {
    database
      .prepare(
        "UPDATE account_link SET unlinked_at = ? WHERE singleton = 1 AND unlinked_at IS NULL",
      )
      .run(now.getTime());
  } finally {
    database.close();
  }
}

/** Return the Service and Account this Environment is currently linked to; undefined if never linked via `sigo login`. */
export function loadAccountLink(directory: string): AccountLink | undefined {
  loadEnvironmentId(directory);
  const database = openLinkDatabase(directory);
  try {
    const row = database
      .prepare(
        "SELECT service, account_id, linked_at, unlinked_at FROM account_link WHERE singleton = 1",
      )
      .get();
    if (
      !row ||
      typeof row.service !== "string" ||
      typeof row.account_id !== "string" ||
      typeof row.linked_at !== "number" ||
      (row.unlinked_at !== null && typeof row.unlinked_at !== "number")
    )
      return undefined;
    return {
      service: row.service,
      accountId: row.account_id,
      linkedAt: new Date(row.linked_at),
      ...(typeof row.unlinked_at === "number" && { unlinkedAt: new Date(row.unlinked_at) }),
    };
  } finally {
    database.close();
  }
}

const TIMEOUT_MS = 10_000;

async function queryLinked(
  link: AccountLink,
  environmentId: string,
  signal?: AbortSignal,
): Promise<boolean | undefined> {
  const body: EnvironmentLinkStatusRequest = { environmentId, accountId: link.accountId };
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(new URL(ENVIRONMENT_LINK_STATUS_PATH, link.service), {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return undefined;
    const status = environmentLinkStatusSchema.safeParse(await response.json());
    return status.success ? status.data.linked : undefined;
  } catch (error) {
    if (signal?.aborted) throw error;
    // Network failure, timeout, or non-JSON: cannot confirm, treat as unknown without altering local state.
    return undefined;
  }
}

/**
 * Verify with the linked Service whether this Environment is still linked to the Account. Skips querying if already
 * recorded as unlinked; persists the unlinked state locally when the Service reports it so offline views can still show it.
 */
export async function checkAccountLink(
  directory: string,
  options: { signal?: AbortSignal } = {},
): Promise<AccountLinkState> {
  const link = loadAccountLink(directory);
  if (!link) return { kind: "not_linked" };
  if (link.unlinkedAt) return { kind: "unlinked", link: { ...link, unlinkedAt: link.unlinkedAt } };
  const linked = await queryLinked(link, loadEnvironmentId(directory), options.signal);
  if (linked === undefined) return { kind: "unknown", link };
  if (linked) return { kind: "linked", link };
  const unlinkedAt = new Date();
  markUnlinked(directory, unlinkedAt);
  return { kind: "unlinked", link: { ...link, unlinkedAt } };
}
