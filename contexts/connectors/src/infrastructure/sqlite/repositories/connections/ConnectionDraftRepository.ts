import { fromBlob, fromJson, isoTime, toBlob, toJson } from "@sigla/do-sqlite";
import type { SealedApiKey } from "@sigla/shared-kernel/server";

import type {
  ConnectClient,
  ConnectionDraftFailure,
  ConnectionDraftStatus,
} from "../../../../domain/connections/connectionDraft";
import type { RepositoryContext } from "../context";

type DraftRow = {
  draft_id: string;
  connector_id: string;
  client: ConnectClient;
  bot_ids_json: string;
  nonce_hash: string;
  code_verifier: string;
  redirect_uri: string;
  status: Exclude<ConnectionDraftStatus, "expired">;
  connection_id: string | null;
  reconnected: number;
  failure: ConnectionDraftFailure | null;
  created_at: string;
  expires_at: string;
  target_connection_id: string | null;
  return_origin: string | null;
  external_account: string | null;
  grant_bot_id: string | null;
};

type HeldRow = {
  pending_connection_id: string | null;
  held_ciphertext: ArrayBuffer | null;
  held_nonce: ArrayBuffer | null;
  held_dek_wrapped: ArrayBuffer | null;
  held_kek_version: number | null;
  held_expires_at: string | null;
  external_subject: string | null;
  external_account: string | null;
  scopes_json: string | null;
  completion_hash: string | null;
};

export interface ConnectionDraft {
  readonly draftId: string;
  readonly connectorId: string;
  readonly client: ConnectClient;
  /** 新连接落成时按 `read` 授予的 bot（ADR-0290 §3 默认 Read）。 */
  readonly botIds: readonly string[];
  /** 一次性 nonce 的 SHA-256（hex）：原文只在加密 `state` 里。 */
  readonly nonceHash: string;
  /** PKCE verifier；消费后清空。 */
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly status: Exclude<ConnectionDraftStatus, "expired">;
  readonly connectionId: string | null;
  readonly reconnected: boolean;
  readonly failure: ConnectionDraftFailure | null;
  readonly createdAt: string;
  readonly expiresAt: string;
  /** 重新授权的目标连接（Reconnect）；新建连接为 null。 */
  readonly targetConnectionId: string | null;
  /** web 发起端的 origin（「已完成」页把完成码交回它）；其余端 null。 */
  readonly returnOrigin: string | null;
  /** `confirming` / `active` 的外部账号显示名。 */
  readonly externalAccount: string | null;
  /** 开写的增量授权（ADR-0290 §4）：回调拿到写 scope 后把这个 bot 的授予落为 `write`；其余为 null。 */
  readonly grantBotId: string | null;
}

/**
 * `confirming` 草稿暂存的东西：确认时原样落进连接（凭据的 AAD 已绑 `connectionId`）。账号绑定（Telegram）不持凭据：`sealed` 与
 * `tokenExpiresAt` 为 null。
 */
export interface HeldConnection {
  readonly connectionId: string;
  readonly sealed: SealedApiKey | null;
  /** access token 到期（ISO）；账号绑定为 null。 */
  readonly tokenExpiresAt: string | null;
  readonly externalSubject: string;
  readonly externalAccount: string;
  readonly scopes: readonly string[];
}

export interface NewConnectionDraft {
  readonly connectorId: string;
  readonly client: ConnectClient;
  readonly botIds: readonly string[];
  readonly nonceHash: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly ttlMs: number;
  readonly targetConnectionId: string | null;
  readonly returnOrigin: string | null;
  /** 开写的增量授权（ADR-0290 §4）：缺省 null。 */
  readonly grantBotId?: string | null;
  /** 账号绑定（SIGLA-2380 review 第 1 条）：发起时就生成的完成码哈希（只回给发起端）；OAuth 在回调时才生成，缺省 null。 */
  readonly completionHash?: string | null;
}

/** 草稿保留多久（过期后仍可读到 `expired` 结果，再久即删）。 */
const DRAFT_RETENTION_MS = 24 * 60 * 60 * 1000;

const COLUMNS =
  "draft_id, connector_id, client, bot_ids_json, nonce_hash, code_verifier, redirect_uri, status, connection_id, reconnected, failure, created_at, expires_at, target_connection_id, return_origin, external_account, grant_bot_id";

/** 清空暂存凭据与完成码（确认 / 取消 / 失败 / 过期）。 */
const WIPE_HELD =
  "held_ciphertext = NULL, held_nonce = NULL, held_dek_wrapped = NULL, held_kek_version = NULL, held_expires_at = NULL, completion_hash = NULL";

/** `connection_drafts`（SIGLA-2391 / SIGLA-2393，ADR-0289 §4 / ADR-0302）。 */
export class ConnectionDraftRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 建草稿，顺手清掉过期草稿的暂存凭据、删掉保留期外的旧草稿（不另设清扫）。 */
  create(input: NewConnectionDraft): ConnectionDraft {
    const now = this.ctx.now();
    const draftId = this.ctx.newId();
    this.sweep(now);
    this.ctx.storage.sql.exec(
      `INSERT INTO conn_connection_drafts (draft_id, connector_id, client, bot_ids_json, nonce_hash, code_verifier,
         redirect_uri, status, connection_id, reconnected, failure, created_at, expires_at, target_connection_id, return_origin,
         grant_bot_id, completion_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, 0, NULL, ?, ?, ?, ?, ?, ?)`,
      draftId,
      input.connectorId,
      input.client,
      toJson(input.botIds),
      input.nonceHash,
      input.codeVerifier,
      input.redirectUri,
      isoTime(now),
      isoTime(new Date(now.getTime() + input.ttlMs)),
      input.targetConnectionId,
      input.returnOrigin,
      input.grantBotId ?? null,
      input.completionHash ?? null,
    );
    const created = this.get(draftId);
    if (created === null) throw new Error("draft insert lost");
    return created;
  }

  get(draftId: string): ConnectionDraft | null {
    const [row] = this.ctx.storage.sql
      .exec<DraftRow>(`SELECT ${COLUMNS} FROM conn_connection_drafts WHERE draft_id = ?`, draftId)
      .toArray();
    return row === undefined ? null : toDraft(row);
  }

  /**
   * 原子消费（回调一次）：只有 `pending`、未过期、nonce 对得上的草稿能消费，消费即清空 verifier 并离开 `pending`——重放、过期、
   * 篡改的 nonce 都拿不到 verifier。返回消费前的草稿（含 verifier）；拿不到 → null。
   */
  consume(draftId: string, nonceHash: string): ConnectionDraft | null {
    return this.ctx.storage.transactionSync(() => {
      const draft = this.get(draftId);
      if (
        draft === null ||
        draft.status !== "pending" ||
        draft.nonceHash !== nonceHash ||
        Date.parse(draft.expiresAt) <= this.ctx.now().getTime()
      ) {
        return null;
      }
      this.ctx.storage.sql.exec(
        "UPDATE conn_connection_drafts SET code_verifier = '', status = 'failed', failure = 'error' WHERE draft_id = ?",
        draftId,
      );
      return draft;
    });
  }

  /**
   * 账号绑定（SIGLA-2400）按 nonce 原子消费：只有这个 connector 的、`pending`、未过期、nonce 哈希对得上的草稿能消费，消费即离开 `pending`
   *（先置 `failed/error`，落成后再 `settle`）。拿不到 → null（重放、过期、伪造都一样）。
   */
  consumeByNonce(connectorId: string, nonceHash: string): ConnectionDraft | null {
    return this.ctx.storage.transactionSync(() => {
      const [row] = this.ctx.storage.sql
        .exec<{ draft_id: string }>(
          `SELECT draft_id FROM conn_connection_drafts
           WHERE connector_id = ? AND nonce_hash = ? AND status = 'pending' AND expires_at > ?`,
          connectorId,
          nonceHash,
          isoTime(this.ctx.now()),
        )
        .toArray();
      if (row === undefined) return null;
      const draft = this.get(row.draft_id);
      if (draft === null) return null;
      this.ctx.storage.sql.exec(
        "UPDATE conn_connection_drafts SET status = 'failed', failure = 'error' WHERE draft_id = ?",
        row.draft_id,
      );
      return draft;
    });
  }

  /**
   * 新外部账号的回调结果：暂存密封凭据、转 `confirming`，有效期从此刻重新算（所有者在授权页停得久，确认也有完整的一段时间）。
   */
  hold(
    draftId: string,
    held: HeldConnection & { readonly sealed: SealedApiKey; readonly tokenExpiresAt: string },
    input: { readonly completionHash: string; readonly ttlMs: number },
  ): void {
    const now = this.ctx.now();
    this.ctx.storage.sql.exec(
      `UPDATE conn_connection_drafts SET status = 'confirming', failure = NULL, pending_connection_id = ?,
         held_ciphertext = ?, held_nonce = ?, held_dek_wrapped = ?, held_kek_version = ?, held_expires_at = ?,
         external_subject = ?, external_account = ?, scopes_json = ?, completion_hash = ?, expires_at = ?
       WHERE draft_id = ?`,
      held.connectionId,
      toBlob(held.sealed.keyCiphertext),
      toBlob(held.sealed.keyNonce),
      toBlob(held.sealed.dekWrapped),
      held.sealed.kekVersion,
      held.tokenExpiresAt,
      held.externalSubject,
      held.externalAccount,
      toJson(held.scopes),
      input.completionHash,
      isoTime(new Date(now.getTime() + input.ttlMs)),
      draftId,
    );
  }

  /**
   * 账号绑定的新 chat（SIGLA-2380 review 第 1 条）：转 `confirming`、暂存外部账号（没有凭据），完成码沿用发起时存下的哈希，有效期从此刻
   * 重新算。
   */
  holdLink(
    draftId: string,
    held: {
      readonly connectionId: string;
      readonly externalSubject: string;
      readonly externalAccount: string;
    },
    ttlMs: number,
  ): void {
    const now = this.ctx.now();
    this.ctx.storage.sql.exec(
      `UPDATE conn_connection_drafts SET status = 'confirming', failure = NULL, pending_connection_id = ?,
         external_subject = ?, external_account = ?, scopes_json = '[]', expires_at = ?
       WHERE draft_id = ? AND completion_hash IS NOT NULL`,
      held.connectionId,
      held.externalSubject,
      held.externalAccount,
      isoTime(new Date(now.getTime() + ttlMs)),
      draftId,
    );
  }

  /** `confirming`、未过期且完成码哈希对得上 → 暂存的连接；否则 null。只读，不改状态。 */
  held(draftId: string, completionHash: string): HeldConnection | null {
    const draft = this.get(draftId);
    if (
      draft === null ||
      draft.status !== "confirming" ||
      Date.parse(draft.expiresAt) <= this.ctx.now().getTime()
    ) {
      return null;
    }
    return this.readHeld(draftId, completionHash);
  }

  /** 取消时尽力撤销用：不核完成码与有效期（调用方已凭会话证明是所有者本人）。 */
  heldForCleanup(draftId: string): HeldConnection | null {
    return this.readHeld(draftId, null);
  }

  private readHeld(draftId: string, completionHash: string | null): HeldConnection | null {
    const [row] = this.ctx.storage.sql
      .exec<HeldRow>(
        `SELECT pending_connection_id, held_ciphertext, held_nonce, held_dek_wrapped, held_kek_version, held_expires_at,
           external_subject, external_account, scopes_json, completion_hash
         FROM conn_connection_drafts WHERE draft_id = ?`,
        draftId,
      )
      .toArray();
    if (
      row === undefined ||
      (completionHash !== null &&
        (row.completion_hash === null || !sameHex(row.completion_hash, completionHash))) ||
      row.pending_connection_id === null ||
      row.external_subject === null ||
      row.external_account === null
    ) {
      return null;
    }
    // 凭据四列要么全有（OAuth），要么全无（账号绑定）；半截 → 坏行。
    const sealedColumns = [
      row.held_ciphertext,
      row.held_nonce,
      row.held_dek_wrapped,
      row.held_kek_version,
      row.held_expires_at,
    ];
    const noSealed = sealedColumns.every((value) => value === null);
    if (!noSealed && sealedColumns.some((value) => value === null)) return null;
    const scopes = fromJson(row.scopes_json ?? "[]");
    return {
      connectionId: row.pending_connection_id,
      sealed:
        noSealed ||
        row.held_ciphertext === null ||
        row.held_nonce === null ||
        row.held_dek_wrapped === null ||
        row.held_kek_version === null
          ? null
          : {
              keyCiphertext: fromBlob(row.held_ciphertext),
              keyNonce: fromBlob(row.held_nonce),
              dekWrapped: fromBlob(row.held_dek_wrapped),
              kekVersion: row.held_kek_version,
            },
      tokenExpiresAt: row.held_expires_at,
      externalSubject: row.external_subject,
      externalAccount: row.external_account,
      scopes: Array.isArray(scopes)
        ? scopes.filter((scope): scope is string => typeof scope === "string")
        : [],
    };
  }

  /** 结论：成功落连接，或失败原因。暂存凭据一并清空。 */
  settle(
    draftId: string,
    result:
      | {
          readonly status: "active";
          readonly connectionId: string;
          readonly reconnected: boolean;
          readonly externalAccount: string;
        }
      | { readonly status: "failed"; readonly failure: ConnectionDraftFailure },
  ): void {
    if (result.status === "active") {
      this.ctx.storage.sql.exec(
        `UPDATE conn_connection_drafts SET status = 'active', connection_id = ?, reconnected = ?, failure = NULL,
           external_account = ?, ${WIPE_HELD} WHERE draft_id = ?`,
        result.connectionId,
        result.reconnected ? 1 : 0,
        result.externalAccount,
        draftId,
      );
    } else {
      this.ctx.storage.sql.exec(
        `UPDATE conn_connection_drafts SET status = 'failed', failure = ?, ${WIPE_HELD} WHERE draft_id = ?`,
        result.failure,
        draftId,
      );
    }
  }

  /**
   * 取消（`DELETE /connections/drafts/:draftId`）：只删还在等（`pending`）或待确认（`confirming`）的。返回删之前的状态（调用方对
   * 待确认的暂存凭据尽力撤销），没删 → null。
   */
  cancel(draftId: string): "pending" | "confirming" | null {
    const [row] = this.ctx.storage.sql
      .exec<{ status: "pending" | "confirming" }>(
        "DELETE FROM conn_connection_drafts WHERE draft_id = ? AND status IN ('pending', 'confirming') RETURNING status",
        draftId,
      )
      .toArray();
    return row?.status ?? null;
  }

  private sweep(now: Date): void {
    this.ctx.storage.sql.exec(
      `UPDATE conn_connection_drafts SET ${WIPE_HELD} WHERE expires_at <= ? AND held_ciphertext IS NOT NULL`,
      isoTime(now),
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM conn_connection_drafts WHERE expires_at < ?",
      isoTime(new Date(now.getTime() - DRAFT_RETENTION_MS)),
    );
  }
}

/** 等长 hex 的常量时间比较。 */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

function toDraft(row: DraftRow): ConnectionDraft {
  const botIds = fromJson(row.bot_ids_json);
  return {
    draftId: row.draft_id,
    connectorId: row.connector_id,
    client: row.client,
    botIds: Array.isArray(botIds)
      ? botIds.filter((id): id is string => typeof id === "string")
      : [],
    nonceHash: row.nonce_hash,
    codeVerifier: row.code_verifier,
    redirectUri: row.redirect_uri,
    status: row.status,
    connectionId: row.connection_id,
    reconnected: row.reconnected === 1,
    failure: row.failure,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    targetConnectionId: row.target_connection_id,
    returnOrigin: row.return_origin,
    externalAccount: row.external_account,
    grantBotId: row.grant_bot_id,
  };
}
