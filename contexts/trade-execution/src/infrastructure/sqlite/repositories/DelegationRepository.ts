import type { ToolNetwork } from "@sigla/agent-tooling";
import { fromBlob, fromJson, isoTime, toBlob, toJson } from "@sigla/do-sqlite";

import {
  delegationKeyDestroyed,
  type Delegation,
  type DelegationEndReason,
  type DelegationStatus,
  type DelegationSubmitFailure,
  type DelegationSubmitFailureReason,
} from "../../../domain/entities/delegation";
import type { AttestedAgentAuthorization } from "../../../domain/value-objects/agentAuthorization";
import type { Venue } from "../../../domain/value-objects/venue";
import type { SealedDelegateKey, WrappedOwnerDek } from "../../crypto/delegationKeyCustody";
import type { RepositoryContext } from "./context";

type DelegationRow = {
  delegation_id: string;
  venue: Venue;
  network: ToolNetwork;
  principal: string;
  delegate_address: string;
  scope: string;
  valid_until: number;
  status: DelegationStatus;
  end_reason: DelegationEndReason | null;
  created_at: string;
  updated_at: string;
  activated_at: string | null;
  submit_failure: DelegationSubmitFailureReason | null;
  submit_failure_at: number | null;
};

const COLUMNS = `delegation_id, venue, network, principal, delegate_address, scope, valid_until, status, end_reason,
  created_at, updated_at, activated_at, submit_failure, submit_failure_at`;

export interface CreateDelegationInput {
  readonly venue: Venue;
  readonly network: ToolNetwork;
  readonly principal: string;
  readonly delegateAddress: string;
  readonly scope: string;
  readonly validUntil: number;
  readonly sealedKey: SealedDelegateKey;
  readonly request: AttestedAgentAuthorization;
}

/**
 * 被「旧地址还在注销」挡住的提交（SIGLA-1829）：`body` = 扣着没发的签名（nonce 未用，到点由 DO 自己发）；
 * null = HL 已吃掉 nonce，到 `retryAt` 前不收手机重签。`attempts` = 已退避的次数。
 */
export interface PendingSubmission {
  readonly body: unknown;
  readonly attempts: number;
  readonly retryAt: number;
}

/** 本所有者上一次被顶替下来、可能还在异步注销的地址。 */
export interface RemovalWatch {
  readonly network: ToolNetwork;
  readonly address: string;
  readonly since: number;
}

/** 签发出去、尚未完结的请求（随委托行存；撤销请求挂在被撤的那份委托上）。 */
export interface OpenAgentAuthorization {
  readonly delegationId: string;
  readonly attested: AttestedAgentAuthorization;
  readonly expiresAt: number;
  readonly submission: PendingSubmission | null;
}

/**
 * `delegation_dek` + `delegations`（schema v10，SIGLA-1827）。只收发密文：委托 key 的加解密在
 * `crypto/delegationKeyCustody`，本仓储既不接收也不返回明文；可回读的 `Delegation` 不含任何 key 材料。
 * 状态迁移的合法性由 domain `nextDelegation` 判定，这里只落库；进终态 / revoking 时同一条 UPDATE 置空密文（= 销毁 key）。
 */
export class DelegationRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  getDek(): WrappedOwnerDek | null {
    const [row] = this.ctx.storage.sql
      .exec<{ dek_wrapped: ArrayBuffer; kek_version: number }>(
        "SELECT dek_wrapped, kek_version FROM te_delegation_dek WHERE id = 1",
      )
      .toArray();
    return row ? { dekWrapped: fromBlob(row.dek_wrapped), kekVersion: row.kek_version } : null;
  }

  /** 首次写入或 KEK 轮换后的重包（整行覆盖，DEK 本身不变）。 */
  saveDek(dek: WrappedOwnerDek): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO te_delegation_dek (id, dek_wrapped, kek_version, created_at) VALUES (1, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET dek_wrapped = excluded.dek_wrapped, kek_version = excluded.kek_version`,
      toBlob(dek.dekWrapped),
      dek.kekVersion,
      isoTime(this.ctx.now()),
    );
  }

  /** 委托 id 即签发它的那份请求的 `requestId`（一份 activate 请求恰好建一份委托；提交路由按它找回委托）。 */
  create(input: CreateDelegationInput): Delegation {
    const at = isoTime(this.ctx.now());
    const id = input.request.request.requestId;
    this.ctx.storage.sql.exec(
      `INSERT INTO te_delegations (delegation_id, venue, network, principal, delegate_address, scope, valid_until, status,
         key_ciphertext, key_nonce, request_json, request_attestation, request_expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.venue,
      input.network,
      input.principal,
      input.delegateAddress,
      input.scope,
      input.validUntil,
      toBlob(input.sealedKey.keyCiphertext),
      toBlob(input.sealedKey.keyNonce),
      toJson(input.request.request),
      toJson({ attestation: input.request.attestation, attester: input.request.attester }),
      input.request.request.expiresAt,
      at,
      at,
    );
    return this.get(id)!;
  }

  get(id: string): Delegation | null {
    const [row] = this.ctx.storage.sql
      .exec<DelegationRow>(`SELECT ${COLUMNS} FROM te_delegations WHERE delegation_id = ?`, id)
      .toArray();
    return row ? toDelegation(row) : null;
  }

  /** 全部委托，新的在前。 */
  list(): Delegation[] {
    return this.ctx.storage.sql
      .exec<DelegationRow>(
        `SELECT ${COLUMNS} FROM te_delegations ORDER BY created_at DESC, rowid DESC`,
      )
      .toArray()
      .map(toDelegation);
  }

  /** 非终态的委托（revoking 已无 key、仍待收口）；`NOT IN` 集合 = domain `isDelegationTerminal`。 */
  listLive(): Delegation[] {
    return this.ctx.storage.sql
      .exec<DelegationRow>(
        `SELECT ${COLUMNS} FROM te_delegations WHERE status NOT IN ('revoked', 'expired') ORDER BY rowid`,
      )
      .toArray()
      .map(toDelegation);
  }

  /** 当前未完结的请求（至多一个，部分唯一索引守）。 */
  openRequest(): OpenAgentAuthorization | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        delegation_id: string;
        request_json: string;
        request_attestation: string;
        request_expires_at: number;
        submission_json: string | null;
        submit_attempts: number;
        submit_retry_at: number | null;
      }>(
        `SELECT delegation_id, request_json, request_attestation, request_expires_at, submission_json, submit_attempts,
           submit_retry_at FROM te_delegations
         WHERE request_json IS NOT NULL`,
      )
      .toArray();
    if (!row) return null;
    const { attestation, attester } = fromJson(row.request_attestation) as {
      attestation: `0x${string}`;
      attester: string;
    };
    return {
      delegationId: row.delegation_id,
      attested: {
        request: fromJson(row.request_json) as AttestedAgentAuthorization["request"],
        attestation,
        attester,
      },
      expiresAt: row.request_expires_at,
      submission:
        row.submit_retry_at === null
          ? null
          : {
              body: row.submission_json === null ? null : fromJson(row.submission_json),
              attempts: row.submit_attempts,
              retryAt: row.submit_retry_at,
            },
    };
  }

  /** 给一份没有未完结请求的委托挂上请求（撤销请求挂在被撤的那份上）；已有请求 / 不在 ⇒ false。 */
  attachRequest(id: string, request: AttestedAgentAuthorization): boolean {
    return (
      this.ctx.storage.sql
        .exec(
          `UPDATE te_delegations SET request_json = ?, request_attestation = ?, request_expires_at = ?, updated_at = ?
           WHERE delegation_id = ? AND request_json IS NULL RETURNING delegation_id`,
          toJson(request.request),
          toJson({ attestation: request.attestation, attester: request.attester }),
          request.request.expiresAt,
          isoTime(this.ctx.now()),
          id,
        )
        .toArray().length > 0
    );
  }

  /** 记（或更新）被挡住的提交（`body` null = 只挡不扣）；只挂在未完结请求上（CHECK 守）。 */
  saveSubmission(id: string, submission: PendingSubmission): void {
    this.ctx.storage.sql.exec(
      `UPDATE te_delegations SET submission_json = ?, submit_attempts = ?, submit_retry_at = ?, updated_at = ?
       WHERE delegation_id = ?`,
      submission.body === null ? null : toJson(submission.body),
      submission.attempts,
      submission.retryAt,
      isoTime(this.ctx.now()),
      id,
    );
  }

  clearSubmission(id: string): void {
    this.ctx.storage.sql.exec(
      `UPDATE te_delegations SET submission_json = NULL, submit_retry_at = NULL, updated_at = ? WHERE delegation_id = ?`,
      isoTime(this.ctx.now()),
      id,
    );
  }

  getRemovalWatch(): RemovalWatch | null {
    const [row] = this.ctx.storage.sql
      .exec<{ network: ToolNetwork; address: string; since: number }>(
        "SELECT network, address, since FROM te_delegation_removal_watch WHERE id = 1",
      )
      .toArray();
    return row ?? null;
  }

  setRemovalWatch(watch: RemovalWatch): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO te_delegation_removal_watch (id, network, address, since) VALUES (1, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET network = excluded.network, address = excluded.address, since = excluded.since`,
      watch.network,
      watch.address,
      watch.since,
    );
  }

  clearRemovalWatch(): void {
    this.ctx.storage.sql.exec("DELETE FROM te_delegation_removal_watch WHERE id = 1");
  }

  /** 还没推过到期提醒的 active 委托 id。 */
  expiryNoticePending(): ReadonlySet<string> {
    return new Set(
      this.ctx.storage.sql
        .exec<{ delegation_id: string }>(
          `SELECT delegation_id FROM te_delegations WHERE status = 'active' AND expiry_notice_at IS NULL`,
        )
        .toArray()
        .map((row) => row.delegation_id),
    );
  }

  markExpiryNoticed(id: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE te_delegations SET expiry_notice_at = ? WHERE delegation_id = ? AND expiry_notice_at IS NULL",
      isoTime(this.ctx.now()),
      id,
    );
  }

  /** 委托 key 密文（签名那一刻用）；终态 / 不存在回 null。 */
  getSealedKey(id: string): SealedDelegateKey | null {
    const [row] = this.ctx.storage.sql
      .exec<{ key_ciphertext: ArrayBuffer | null; key_nonce: ArrayBuffer | null }>(
        "SELECT key_ciphertext, key_nonce FROM te_delegations WHERE delegation_id = ?",
        id,
      )
      .toArray();
    if (!row || row.key_ciphertext === null || row.key_nonce === null) return null;
    return { keyCiphertext: fromBlob(row.key_ciphertext), keyNonce: fromBlob(row.key_nonce) };
  }

  /**
   * 落一次状态迁移（`expected` = 读到的旧状态，乐观并发：被别的调用先改了就回 null）。进 active 记激活时刻并清请求；
   * 进终态 / revoking 同时销毁 key 与请求（撤销请求随后由 `attachRequest` 挂上）。
   */
  transition(
    id: string,
    expected: DelegationStatus,
    next: { readonly status: DelegationStatus; readonly endReason: DelegationEndReason | null },
  ): Delegation | null {
    const at = isoTime(this.ctx.now());
    const terminal = delegationKeyDestroyed(next.status);
    const settled = terminal || next.status === "active";
    const changed = this.ctx.storage.sql
      .exec(
        `UPDATE te_delegations SET status = ?, end_reason = ?, updated_at = ?,
           activated_at = CASE WHEN ? = 'active' THEN ? ELSE activated_at END,
           key_ciphertext = CASE WHEN ? THEN NULL ELSE key_ciphertext END,
           key_nonce = CASE WHEN ? THEN NULL ELSE key_nonce END,
           request_json = CASE WHEN ? THEN NULL ELSE request_json END,
           request_attestation = CASE WHEN ? THEN NULL ELSE request_attestation END,
           request_expires_at = CASE WHEN ? THEN NULL ELSE request_expires_at END,
           submission_json = CASE WHEN ? THEN NULL ELSE submission_json END,
           submit_retry_at = CASE WHEN ? THEN NULL ELSE submit_retry_at END
         WHERE delegation_id = ? AND status = ? RETURNING delegation_id`,
        next.status,
        next.endReason,
        at,
        next.status,
        at,
        terminal ? 1 : 0,
        terminal ? 1 : 0,
        settled ? 1 : 0,
        settled ? 1 : 0,
        settled ? 1 : 0,
        settled ? 1 : 0,
        settled ? 1 : 0,
        id,
        expected,
      )
      .toArray().length;
    return changed > 0 ? this.get(id) : null;
  }

  /** 记下最近一次 HL 明确拒绝（名额满或其它未识别）。再次签发或提交成功后由 `clearSubmitFailure` 清掉。 */
  recordSubmitFailure(id: string, failure: DelegationSubmitFailure): void {
    this.ctx.storage.sql.exec(
      `UPDATE te_delegations SET submit_failure = ?, submit_failure_at = ?, updated_at = ? WHERE delegation_id = ?`,
      failure.reason,
      failure.at,
      isoTime(this.ctx.now()),
      id,
    );
  }

  /** 再次签发或 HL 收下这次提交：清掉上次拒绝。没有记录时不动 `updated_at`。 */
  clearSubmitFailure(id: string): void {
    this.ctx.storage.sql.exec(
      `UPDATE te_delegations SET submit_failure = NULL, submit_failure_at = NULL, updated_at = ?
       WHERE delegation_id = ? AND submit_failure IS NOT NULL`,
      isoTime(this.ctx.now()),
      id,
    );
  }
}

function toDelegation(row: DelegationRow): Delegation {
  return {
    id: row.delegation_id,
    venue: row.venue,
    network: row.network,
    principal: row.principal,
    delegateAddress: row.delegate_address,
    scope: row.scope,
    validUntil: row.valid_until,
    status: row.status,
    endReason: row.end_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    activatedAt: row.activated_at,
    lastSubmitFailure:
      row.submit_failure === null || row.submit_failure_at === null
        ? null
        : { reason: row.submit_failure, at: row.submit_failure_at },
  };
}
