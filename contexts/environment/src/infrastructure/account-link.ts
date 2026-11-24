import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  ENVIRONMENT_LINK_STATUS_PATH,
  environmentLinkStatusSchema,
  type EnvironmentLinkStatusRequest,
} from "@herdbeat/relay/contract";

import { loadEnvironmentId } from "./environment-identity.ts";

// 环境本机记下的账号链接（`herdbeat login` 写入）。账号被删除或解除链接时，云端删掉 EnvironmentLink，
// 环境查询到后在本机记下「账号已解除」；已信任的设备在环境本机，云端不碰，由用户决定是否撤销。

export interface AccountLink {
  /** 环境挂在哪个 Herdbeat 服务上（origin）。 */
  service: string;
  accountId: string;
  linkedAt: Date;
  /** 查询到服务已解除链接的时间；仍挂着时没有该字段。 */
  unlinkedAt?: Date;
}

export type AccountLinkState =
  | { kind: "not_linked" }
  | { kind: "linked"; link: AccountLink }
  | { kind: "unlinked"; link: AccountLink & { unlinkedAt: Date } }
  /** 服务暂时不可达或响应异常，无法确认。 */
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
  // HERD-37 建的表没有 unlinked_at：补列，原有链接视为仍挂着。
  const columns = database.prepare("PRAGMA table_info(account_link)").all();
  if (!columns.some((column) => column.name === "unlinked_at"))
    database.exec("ALTER TABLE account_link ADD COLUMN unlinked_at INTEGER");
  return database;
}

/** `herdbeat login` 成功后记下链接；重新登录会清掉此前的「账号已解除」。 */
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

/** 环境当前挂在哪个服务的哪个账号上；没有 `herdbeat login` 过时返回 undefined。 */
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
    // 断网、超时或非 JSON：无法确认，按 unknown 处理，不改本机记录。
    return undefined;
  }
}

/**
 * 向所链接的服务确认环境是否仍挂在账号上。已记下解除的不再查询；
 * 服务答复已解除时在本机记下，之后离线也能显示「账号已解除」。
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
