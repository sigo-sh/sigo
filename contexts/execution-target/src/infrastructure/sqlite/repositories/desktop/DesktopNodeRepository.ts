import { fromFlag, fromJson, isoTime, toFlag, toJson } from "@sigla/do-sqlite";

import type { DesktopNode, DesktopNodeStatus } from "../../../../domain/entities/desktopNode";
import {
  DesktopNodeMirrorSchema,
  type DesktopNodeMirror,
} from "../../../../domain/value-objects/desktop/desktopNodeProtocol";
import type { RepositoryContext } from "../context";

type NodeRow = {
  node_id: string;
  name: string;
  parent_session_id: string;
  status: DesktopNodeStatus;
  public_key: string | null;
  mirror: string | null;
  disabled_remotely: number;
  app_version: string | null;
  last_seen_at: string | null;
  created_at: string;
};

const NODE_COLUMNS =
  "node_id, name, parent_session_id, status, public_key, mirror, disabled_remotely, app_version, last_seen_at, created_at";

/**
 * `desktop_nodes` / `desktop_node_nonces` / `desktop_node_tickets`（SIGLA-2245，ADR-0262）。接入码与 ticket 原文只回给客户端，
 * 库里只存 SHA-256；消费都是单条 `UPDATE / DELETE … RETURNING`，并发也只有一条拿到。
 */
export class DesktopNodeRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(nodeId: string): DesktopNode | null {
    const [row] = this.ctx.storage.sql
      .exec<NodeRow>(`SELECT ${NODE_COLUMNS} FROM xt_desktop_nodes WHERE node_id = ?`, nodeId)
      .toArray();
    return row ? nodeOf(row) : null;
  }

  list(): DesktopNode[] {
    return this.ctx.storage.sql
      .exec<NodeRow>(`SELECT ${NODE_COLUMNS} FROM xt_desktop_nodes ORDER BY created_at, node_id`)
      .toArray()
      .map(nodeOf);
  }

  /** 新建 `enrolling` 行并发接入码：回 `nodeId` 与原文（只此一次）。 */
  async enroll(input: {
    readonly name: string;
    readonly parentSessionId: string;
    readonly ttlMs: number;
  }): Promise<{ nodeId: string; code: string; expiresAt: string }> {
    const nodeId = this.ctx.newId();
    const code = randomToken();
    const now = this.ctx.now();
    const expiresAt = isoTime(new Date(now.getTime() + input.ttlMs));
    this.ctx.storage.sql.exec(
      `INSERT INTO xt_desktop_nodes (node_id, name, parent_session_id, status, enrollment_code_hash, enrollment_expires_at, created_at)
       VALUES (?, ?, ?, 'enrolling', ?, ?, ?)`,
      nodeId,
      input.name,
      input.parentSessionId,
      await sha256Hex(code),
      expiresAt,
      isoTime(now),
    );
    return { nodeId, code, expiresAt };
  }

  /** 认领：接入码存在、未过期、仍是 `enrolling` → 写公钥转 `active`，接入码作废；否则 null。重用 / 过期都拿不到。 */
  async claim(code: string, publicKey: string): Promise<DesktopNode | null> {
    const [row] = this.ctx.storage.sql
      .exec<NodeRow>(
        `UPDATE xt_desktop_nodes
           SET status = 'active', public_key = ?, enrollment_code_hash = NULL, enrollment_expires_at = NULL
         WHERE enrollment_code_hash = ? AND status = 'enrolling' AND enrollment_expires_at > ?
         RETURNING ${NODE_COLUMNS}`,
        publicKey,
        await sha256Hex(code),
        isoTime(this.ctx.now()),
      )
      .toArray();
    return row ? nodeOf(row) : null;
  }

  /** 改名（所有者内唯一由调用方算好，见 `uniqueDesktopNodeName`）；节点不存在 / 已移除 → false。 */
  rename(nodeId: string, name: string): boolean {
    return (
      this.ctx.storage.sql
        .exec<{ node_id: string }>(
          "UPDATE xt_desktop_nodes SET name = ? WHERE node_id = ? AND status = 'active' RETURNING node_id",
          name,
          nodeId,
        )
        .toArray().length > 0
    );
  }

  /** 记下一次性 nonce：已用过 → false（重放）。 */
  useNonce(nodeId: string, nonce: string, ttlMs: number): boolean {
    const [row] = this.ctx.storage.sql
      .exec<{ nonce: string }>(
        `INSERT INTO xt_desktop_node_nonces (node_id, nonce, expires_at) VALUES (?, ?, ?)
         ON CONFLICT (node_id, nonce) DO NOTHING RETURNING nonce`,
        nodeId,
        nonce,
        isoTime(new Date(this.ctx.now().getTime() + ttlMs)),
      )
      .toArray();
    return row !== undefined;
  }

  async issueTicket(nodeId: string, ttlMs: number): Promise<string> {
    const ticket = randomToken();
    this.ctx.storage.sql.exec(
      "INSERT INTO xt_desktop_node_tickets (ticket_hash, node_id, expires_at) VALUES (?, ?, ?)",
      await sha256Hex(ticket),
      nodeId,
      isoTime(new Date(this.ctx.now().getTime() + ttlMs)),
    );
    return ticket;
  }

  /** 原子消费：存在且未过期 → 绑定的 `nodeId`；否则 null。无论结果如何 ticket 都已作废。 */
  async consumeTicket(ticket: string): Promise<string | null> {
    const [row] = this.ctx.storage.sql
      .exec<{ node_id: string; expires_at: string }>(
        "DELETE FROM xt_desktop_node_tickets WHERE ticket_hash = ? RETURNING node_id, expires_at",
        await sha256Hex(ticket),
      )
      .toArray();
    if (!row) return null;
    return row.expires_at > isoTime(this.ctx.now()) ? row.node_id : null;
  }

  setMirror(nodeId: string, mirror: DesktopNodeMirror): void {
    this.ctx.storage.sql.exec(
      "UPDATE xt_desktop_nodes SET mirror = ? WHERE node_id = ?",
      toJson(mirror),
      nodeId,
    );
  }

  setAppVersion(nodeId: string, appVersion: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE xt_desktop_nodes SET app_version = ? WHERE node_id = ?",
      appVersion,
      nodeId,
    );
  }

  touch(nodeId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE xt_desktop_nodes SET last_seen_at = ? WHERE node_id = ?",
      isoTime(this.ctx.now()),
      nodeId,
    );
  }

  /** 远程关：镜像里的开关当场置关（三端立刻显示「已关」、不再是候选），并记下「待送达」；送达后由 `remoteDisableDelivered` 清。 */
  disableRemotely(nodeId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec<{ node_id: string }>(
          `UPDATE xt_desktop_nodes
             SET disabled_remotely = ?,
                 mirror = CASE WHEN mirror IS NULL THEN NULL ELSE json_set(mirror, '$.enabled', json('false')) END
           WHERE node_id = ? AND status = 'active' RETURNING node_id`,
          toFlag(true),
          nodeId,
        )
        .toArray().length > 0
    );
  }

  /** 远程关已在握手里送达（`4006`）：清掉待执行标记，本机重新打开后就能连上。 */
  remoteDisableDelivered(nodeId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE xt_desktop_nodes SET disabled_remotely = ? WHERE node_id = ?",
      toFlag(false),
      nodeId,
    );
  }

  markRevoked(nodeId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec<{ node_id: string }>(
          "UPDATE xt_desktop_nodes SET status = 'revoked' WHERE node_id = ? RETURNING node_id",
          nodeId,
        )
        .toArray().length > 0
    );
  }

  /** 删行（nonce / ticket 随外键级联）。 */
  delete(nodeId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM xt_desktop_nodes WHERE node_id = ?", nodeId);
  }

  /** 清掉过期的接入行（没认领的 `enrolling`）、nonce 与 ticket。 */
  deleteExpired(): void {
    const now = isoTime(this.ctx.now());
    this.ctx.storage.sql.exec(
      "DELETE FROM xt_desktop_nodes WHERE status = 'enrolling' AND enrollment_expires_at <= ?",
      now,
    );
    this.ctx.storage.sql.exec("DELETE FROM xt_desktop_node_nonces WHERE expires_at <= ?", now);
    this.ctx.storage.sql.exec("DELETE FROM xt_desktop_node_tickets WHERE expires_at <= ?", now);
  }
}

function nodeOf(row: NodeRow): DesktopNode {
  const mirror =
    row.mirror === null ? null : DesktopNodeMirrorSchema.safeParse(fromJson(row.mirror));
  return {
    nodeId: row.node_id,
    name: row.name,
    parentSessionId: row.parent_session_id,
    status: row.status,
    publicKey: row.public_key,
    mirror: mirror?.success ? mirror.data : null,
    disabledRemotely: fromFlag(row.disabled_remotely),
    appVersion: row.app_version,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };
}

function randomToken(): string {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  let binary = "";
  for (const byte of raw) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
