import { isoTime } from "@sigla/do-sqlite";

import type { DesktopApproverPairingOutcome } from "../../../../domain/value-objects/desktop/desktopNodeProtocol";
import type { RepositoryContext } from "../context";

/** 扫码钉住在 DO 这边的状态：`pending` = 已转给电脑、等结论。 */
export type DesktopApproverPairingStatus = "pending" | DesktopApproverPairingOutcome;

export interface DesktopApproverRecord {
  readonly approverId: string;
  readonly sessionId: string;
  readonly deviceName: string;
}

type PairingBindingRow = {
  approver_id: string;
  session_id: string;
  device_name: string;
  public_key: string;
};

/** 结论保留时长：手机结果页轮询用，过后清掉。 */
const PAIRING_RETENTION_MS = 3_600_000;

/**
 * `desktop_approvers` / `desktop_approver_removals` / `desktop_approver_pairings`（SIGLA-2252，见 schemaV43）。
 * 审批公钥的权威在电脑 main；这里只记「哪把钥属于哪条手机会话」「哪台电脑还欠一次删除」「扫码请求的结论」。
 */
export class DesktopApproverRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 电脑确认写入后落归属（同一部手机重钉 = 覆盖会话与名字）。只由 `promotePairing` 调。 */
  private upsertApprover(input: {
    readonly approverId: string;
    readonly sessionId: string;
    readonly deviceName: string;
    readonly publicKey: string;
  }): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO xt_desktop_approvers (approver_id, session_id, device_name, public_key, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (approver_id) DO UPDATE SET session_id = excluded.session_id, device_name = excluded.device_name`,
      input.approverId,
      input.sessionId,
      input.deviceName,
      input.publicKey,
      isoTime(this.ctx.now()),
    );
  }

  approvers(): DesktopApproverRecord[] {
    return this.ctx.storage.sql
      .exec<{ approver_id: string; session_id: string; device_name: string }>(
        "SELECT approver_id, session_id, device_name FROM xt_desktop_approvers ORDER BY approver_id",
      )
      .toArray()
      .map((row) => ({
        approverId: row.approver_id,
        sessionId: row.session_id,
        deviceName: row.device_name,
      }));
  }

  deleteApprover(approverId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM xt_desktop_approvers WHERE approver_id = ?", approverId);
  }

  /** 这台电脑欠删的审批手机。 */
  removalsOf(nodeId: string): Set<string> {
    return new Set(
      this.ctx.storage.sql
        .exec<{ approver_id: string }>(
          "SELECT approver_id FROM xt_desktop_approver_removals WHERE node_id = ?",
          nodeId,
        )
        .toArray()
        .map((row) => row.approver_id),
    );
  }

  addRemoval(nodeId: string, approverId: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO xt_desktop_approver_removals (node_id, approver_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT (node_id, approver_id) DO NOTHING`,
      nodeId,
      approverId,
      isoTime(this.ctx.now()),
    );
  }

  /** 镜像里已经没有它（删除送达）/ 重新钉住：清掉欠删记录。 */
  clearRemoval(nodeId: string, approverId: string): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM xt_desktop_approver_removals WHERE node_id = ? AND approver_id = ?",
      nodeId,
      approverId,
    );
  }

  /** 电脑被移除：它的欠删记录与扫码请求一并清掉。 */
  forgetNode(nodeId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM xt_desktop_approver_removals WHERE node_id = ?", nodeId);
    this.ctx.storage.sql.exec("DELETE FROM xt_desktop_approver_pairings WHERE node_id = ?", nodeId);
  }

  /** 手机扫码回传：落一行 `pending`（带上会话 / 名字 / 公钥，等电脑确认后才成为归属）；顺带清 1 小时前的旧请求。 */
  createPairing(input: {
    readonly nodeId: string;
    readonly approverId: string;
    readonly sessionId: string;
    readonly deviceName: string;
    readonly publicKey: string;
  }): string {
    const now = this.ctx.now();
    this.ctx.storage.sql.exec(
      "DELETE FROM xt_desktop_approver_pairings WHERE created_at <= ?",
      isoTime(new Date(now.getTime() - PAIRING_RETENTION_MS)),
    );
    const pairingId = this.ctx.newId();
    this.ctx.storage.sql.exec(
      `INSERT INTO xt_desktop_approver_pairings
         (pairing_id, node_id, approver_id, session_id, device_name, public_key, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      pairingId,
      input.nodeId,
      input.approverId,
      input.sessionId,
      input.deviceName,
      input.publicKey,
      isoTime(now),
    );
    return pairingId;
  }

  /**
   * 执行器回的结论只写一次（只认 `pending` → 终态），且只认发给这台电脑的那次。`added` 时把请求里的会话 / 名字 / 公钥落成归属。
   */
  settlePairing(
    nodeId: string,
    pairingId: string,
    outcome: DesktopApproverPairingOutcome,
  ): { readonly approverId: string } | null {
    const [row] = this.ctx.storage.sql
      .exec<PairingBindingRow>(
        `UPDATE xt_desktop_approver_pairings SET status = ?
          WHERE pairing_id = ? AND node_id = ? AND status = 'pending'
          RETURNING approver_id, session_id, device_name, public_key`,
        outcome,
        pairingId,
        nodeId,
      )
      .toArray();
    if (row === undefined || outcome !== "added") return null;
    this.bind(row);
    return { approverId: row.approver_id };
  }

  /**
   * 镜像里先出现了这部手机（main 写入后先推镜像、再回结论）：把这台电脑上它最近一次 `pending` 请求结成 `added` 并落归属。
   * 没有在等的请求 → false（调用方按「DO 不认识」处理）。
   */
  promotePending(nodeId: string, approverId: string): boolean {
    const [row] = this.ctx.storage.sql
      .exec<PairingBindingRow>(
        `UPDATE xt_desktop_approver_pairings SET status = 'added'
          WHERE pairing_id = (
            SELECT pairing_id FROM xt_desktop_approver_pairings
             WHERE node_id = ? AND approver_id = ? AND status = 'pending'
             ORDER BY created_at DESC LIMIT 1)
          RETURNING approver_id, session_id, device_name, public_key`,
        nodeId,
        approverId,
      )
      .toArray();
    if (row === undefined) return false;
    this.bind(row);
    return true;
  }

  private bind(row: PairingBindingRow): void {
    this.upsertApprover({
      approverId: row.approver_id,
      sessionId: row.session_id,
      deviceName: row.device_name,
      publicKey: row.public_key,
    });
  }

  pairing(pairingId: string): {
    readonly nodeId: string;
    readonly approverId: string;
    readonly status: DesktopApproverPairingStatus;
    readonly createdAt: string;
  } | null {
    const [row] = this.ctx.storage.sql
      .exec<{ node_id: string; approver_id: string; status: string; created_at: string }>(
        "SELECT node_id, approver_id, status, created_at FROM xt_desktop_approver_pairings WHERE pairing_id = ?",
        pairingId,
      )
      .toArray();
    return row
      ? {
          nodeId: row.node_id,
          approverId: row.approver_id,
          status: row.status as DesktopApproverPairingStatus,
          createdAt: row.created_at,
        }
      : null;
  }
}
