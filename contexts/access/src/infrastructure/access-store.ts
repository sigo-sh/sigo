import { watch } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

import {
  accessPolicySchema,
  APPROVAL_LIFETIME_MS,
  deviceAdditionSchema,
  deviceKindSchema,
  type AccessPolicy,
  type ApprovalStatus,
  type DeviceAddition,
  type DeviceLabel,
  type PendingApproval,
} from "../contract.ts";
import {
  ACCESS_DATABASE_FILE,
  createSession,
  digest,
  newToken,
  openAccessDatabase,
  SESSION_LIFETIME_SECONDS,
  touchDevice,
  transaction,
  type RevocationCascade,
} from "./access-database.ts";
import { AddDeviceTickets } from "./ticket-store.ts";

/** 已拒绝或过期的批准请求再保留一小时，等待中的设备据此看到「已拒绝」或「已过期」。 */
const APPROVAL_RETENTION_MS = 60 * 60 * 1000;
/** 设备表里的一行（未含 online，online 由运行中的连接决定）。 */
export interface StoredDevice {
  id: string;
  name: string | null;
  kind: DeviceLabel["kind"] | null;
  addedVia: DeviceAddition;
  addedAt: number | null;
  lastActiveAt: number | null;
  confirmed: boolean;
}

function storedDevice(row: Record<string, unknown>): StoredDevice | undefined {
  const { id, name, kind, added_via, added_at, last_active_at, confirmed } = row;
  const via = deviceAdditionSchema.safeParse(added_via);
  if (typeof id !== "string" || !via.success) return undefined;
  const parsedKind = deviceKindSchema.safeParse(kind);
  return {
    id,
    name: typeof name === "string" ? name : null,
    kind: parsedKind.success ? parsedKind.data : null,
    addedVia: via.data,
    addedAt: typeof added_at === "number" ? added_at : null,
    lastActiveAt: typeof last_active_at === "number" ? last_active_at : null,
    confirmed: confirmed !== 0,
  };
}

function pendingApproval(row: Record<string, unknown>): PendingApproval | undefined {
  const { device_id, name, kind, code, expires_at } = row;
  if (typeof device_id !== "string" || typeof code !== "string" || typeof expires_at !== "number")
    return undefined;
  const parsedKind = deviceKindSchema.safeParse(kind);
  return {
    deviceId: device_id,
    name: typeof name === "string" ? name : null,
    kind: parsedKind.success ? parsedKind.data : null,
    code,
    expiresAt: expires_at,
  };
}

/** 兑换 grant 的结果：直接受信（含已受信设备重新取会话）、进入批准、或被拒。 */
export type GrantRedemptionResult =
  | { kind: "trusted"; session: string; newDevice: boolean }
  | { kind: "pending"; session: string; request: PendingApproval }
  | "replayed"
  | "revoked";

/** access.sqlite 上的设备、会话、grant、AccessPolicy 与批准请求；ticket 见 `tickets`。 */
export class AccessStore {
  readonly #db: DatabaseSync;
  readonly #cascades: readonly RevocationCascade[];
  readonly #directory: string;
  readonly tickets: AddDeviceTickets;

  constructor(directory: string, cascades: readonly RevocationCascade[] = []) {
    this.#directory = directory;
    this.#db = openAccessDatabase(directory, cascades);
    this.#cascades = cascades;
    this.tickets = new AddDeviceTickets(this.#db);
  }

  /**
   * 兑换 BootstrapGrant：记下已用 jti 与信任设备（或建 PendingApproval）在同一事务里。
   * jti 已用过返回 "replayed"，设备被本机撤销或拒绝过返回 "revoked"（账号代签不能推翻本机的决定）。
   * 已受信的设备直接建 AccessSession。新设备按 AccessPolicy：`trust` 时以「未确认」入列并建会话
   * （`newDevice` 为 true）；`approve` 时建 PendingApproval（同一设备的旧请求被替换），下发的 token
   * 要等批准事务才登记为 AccessSession。
   */
  redeemGrant(
    grant: { jti: string; expiresAt: number },
    deviceId: string,
    label: DeviceLabel | undefined,
    code: string,
  ): GrantRedemptionResult {
    return transaction(this.#db, () => {
      const now = Date.now();
      this.#db.prepare("DELETE FROM used_grants WHERE expires_at <= ?").run(now);
      let result: GrantRedemptionResult;
      if (this.#db.prepare("SELECT 1 FROM revoked_devices WHERE id = ?").get(deviceId)) {
        result = "revoked";
      } else if (
        this.#db
          .prepare("INSERT OR IGNORE INTO used_grants VALUES (?, ?)")
          .run(grant.jti, grant.expiresAt).changes !== 1
      ) {
        result = "replayed";
      } else if (
        !this.#db.prepare("SELECT 1 FROM devices WHERE id = ?").get(deviceId) &&
        this.policy() === "approve"
      ) {
        const session = newToken();
        const request: PendingApproval = {
          deviceId,
          name: label?.name ?? null,
          kind: label?.kind ?? null,
          code,
          expiresAt: now + APPROVAL_LIFETIME_MS,
        };
        this.#db
          .prepare("DELETE FROM pending_approvals WHERE expires_at <= ?")
          .run(now - APPROVAL_RETENTION_MS);
        this.#db
          .prepare("INSERT OR REPLACE INTO pending_approvals VALUES (?, ?, ?, ?, ?, ?, ?, NULL)")
          .run(deviceId, digest(session), request.name, request.kind, code, now, request.expiresAt);
        result = { kind: "pending", session, request };
      } else {
        const inserted = this.#db
          .prepare(
            "INSERT OR IGNORE INTO devices (id, name, kind, added_via, added_at, confirmed) VALUES (?, ?, ?, 'account', ?, 0)",
          )
          .run(deviceId, label?.name ?? null, label?.kind ?? null, now);
        const session = this.createSession(deviceId);
        if (!session) throw new Error("Could not create an access session.");
        result = { kind: "trusted", session, newDevice: inserted.changes === 1 };
      }
      return result;
    });
  }

  /** AccessPolicy；从未设置过时为 `trust`（默认直接信任）。 */
  policy(): AccessPolicy {
    const parsed = accessPolicySchema.safeParse(
      this.#db.prepare("SELECT policy FROM access_policy WHERE singleton = 1").get()?.policy,
    );
    return parsed.success ? parsed.data : "trust";
  }

  setPolicy(policy: AccessPolicy): void {
    this.#db.prepare("INSERT OR REPLACE INTO access_policy VALUES (1, ?)").run(policy);
  }

  /** 尚未过期、未被拒绝的批准请求，按请求先后排列。 */
  pendingApprovals(): PendingApproval[] {
    return this.#db
      .prepare(
        "SELECT device_id, name, kind, code, expires_at FROM pending_approvals WHERE denied_at IS NULL AND expires_at > ? ORDER BY requested_at, device_id",
      )
      .all(Date.now())
      .flatMap((row) => pendingApproval(row) ?? []);
  }

  /**
   * 批准：同一事务里消费 PendingApproval、建 TrustedDevice（已确认）、把请求时下发的 token 登记为 AccessSession。
   * 请求不存在、已过期或已被拒绝时返回 false。
   */
  approve(deviceId: string): boolean {
    return transaction(this.#db, () => {
      const now = Date.now();
      const row = this.#db
        .prepare(
          "SELECT session_digest, name, kind FROM pending_approvals WHERE device_id = ? AND denied_at IS NULL AND expires_at > ?",
        )
        .get(deviceId, now);
      let approved = false;
      if (row && typeof row.session_digest === "string") {
        this.#db.prepare("DELETE FROM pending_approvals WHERE device_id = ?").run(deviceId);
        this.#db
          .prepare(
            "INSERT INTO devices (id, name, kind, added_via, added_at, confirmed) VALUES (?, ?, ?, 'account', ?, 1)",
          )
          .run(deviceId, row.name ?? null, row.kind ?? null, now);
        this.#db
          .prepare("INSERT INTO sessions VALUES (?, ?, ?)")
          .run(row.session_digest, deviceId, now + SESSION_LIFETIME_SECONDS * 1000);
        this.touchDevice(deviceId);
        approved = true;
      }
      return approved;
    });
  }

  /**
   * 拒绝：同一事务里把请求标为已拒绝（等待中的设备据此显示「已拒绝」），并记入撤销表，
   * 账号再代签也不能让它进来。请求不存在、已过期或已处理时返回 false。
   */
  deny(deviceId: string): boolean {
    return transaction(this.#db, () => {
      const now = Date.now();
      const denied =
        this.#db
          .prepare(
            "UPDATE pending_approvals SET denied_at = ? WHERE device_id = ? AND denied_at IS NULL AND expires_at > ?",
          )
          .run(now, deviceId, now).changes === 1;
      if (denied)
        this.#db.prepare("INSERT OR REPLACE INTO revoked_devices VALUES (?, ?)").run(deviceId, now);
      return denied;
    });
  }

  /** 等待中的设备凭请求时下发的 token 查状态；token 已是有效会话即已批准，查不到视为已过期。 */
  approvalStatus(session: string): ApprovalStatus {
    if (this.sessionDevice(session)) return { state: "approved" };
    const row = this.#db
      .prepare("SELECT expires_at, denied_at FROM pending_approvals WHERE session_digest = ?")
      .get(digest(session));
    if (typeof row?.denied_at === "number") return { state: "denied" };
    if (typeof row?.expires_at === "number" && row.expires_at > Date.now())
      return { state: "pending", expiresAt: row.expires_at };
    return { state: "expired" };
  }

  trustedDeviceIds(): string[] {
    return this.#db
      .prepare("SELECT id FROM devices ORDER BY id")
      .all()
      .flatMap(({ id }) => (typeof id === "string" ? [id] : []));
  }

  /** 能访问这台电脑的设备，按接入先后排列（旧库没有添加时间的排在最前）。 */
  devices(): StoredDevice[] {
    return this.#db
      .prepare(
        "SELECT id, name, kind, added_via, added_at, last_active_at, confirmed FROM devices ORDER BY added_at IS NOT NULL, added_at, id",
      )
      .all()
      .flatMap((row) => storedDevice(row) ?? []);
  }

  /** 「是我」：把经账号自动信任的设备标为已确认；设备不存在返回 false。 */
  confirmDevice(deviceId: string): boolean {
    return (
      this.#db.prepare("UPDATE devices SET confirmed = 1 WHERE id = ?").run(deviceId).changes === 1
    );
  }

  /**
   * 撤销设备：同一事务里删全部会话、删设备、记入撤销表，并删除附加库里按设备登记的行（推送登记）。
   * 设备本不受信时返回 false（仍记撤销）。
   */
  revokeDevice(deviceId: string): boolean {
    return transaction(this.#db, () => {
      this.#db.prepare("DELETE FROM sessions WHERE device_id = ?").run(deviceId);
      for (const { name, table, column } of this.#cascades) {
        const exists = this.#db
          .prepare(`SELECT 1 FROM ${name}.sqlite_master WHERE type = 'table' AND name = ?`)
          .get(table);
        if (exists)
          this.#db.prepare(`DELETE FROM ${name}.${table} WHERE ${column} = ?`).run(deviceId);
      }
      const removed =
        this.#db.prepare("DELETE FROM devices WHERE id = ?").run(deviceId).changes === 1;
      this.#db
        .prepare("INSERT OR REPLACE INTO revoked_devices VALUES (?, ?)")
        .run(deviceId, Date.now());
      return removed;
    });
  }

  /** 本机撤销或拒绝过的设备，最近的在前。 */
  revokedDevices(): { id: string; revokedAt: number }[] {
    return this.#db
      .prepare("SELECT id, revoked_at FROM revoked_devices ORDER BY revoked_at DESC, id")
      .all()
      .flatMap(({ id, revoked_at }) =>
        typeof id === "string" && typeof revoked_at === "number"
          ? [{ id, revokedAt: revoked_at }]
          : [],
      );
  }

  /**
   * 解除撤销（本机所有者的明确操作）：删撤销记录和已拒绝的批准请求，设备之后可以再经账号接入，
   * 仍按当前 AccessPolicy 决定直接信任还是要核对码。没有该撤销记录时返回 false。
   */
  restoreDevice(deviceId: string): boolean {
    return transaction(this.#db, () => {
      const restored =
        this.#db.prepare("DELETE FROM revoked_devices WHERE id = ?").run(deviceId).changes === 1;
      this.#db
        .prepare("DELETE FROM pending_approvals WHERE device_id = ? AND denied_at IS NOT NULL")
        .run(deviceId);
      return restored;
    });
  }

  /**
   * 库文件被改动时回调（含别的进程，例如 `sigo devices revoke` 在命令行里打开同一个库撤销）。文件系统通知，
   * 不轮询；回调可能多发，调用方按库里的现状重新核对。
   */
  watchChanges(onChange: () => void): () => void {
    const watcher = watch(this.#directory, (_event, name) => {
      if (name?.startsWith(ACCESS_DATABASE_FILE)) onChange();
    });
    watcher.unref();
    return () => watcher.close();
  }

  sessionDevice(session: string): string | undefined {
    const deviceId = this.#db
      .prepare("SELECT device_id FROM sessions WHERE digest = ? AND expires_at > ?")
      .get(digest(session), Date.now())?.device_id;
    return typeof deviceId === "string" ? deviceId : undefined;
  }

  /** 会话的到期时刻（毫秒）；会话无效时为 undefined。 */
  sessionExpiresAt(session: string): number | undefined {
    const expiresAt = this.#db
      .prepare("SELECT expires_at FROM sessions WHERE digest = ? AND expires_at > ?")
      .get(digest(session), Date.now())?.expires_at;
    return typeof expiresAt === "number" ? expiresAt : undefined;
  }

  /** 退出：删会话；等待批准的设备取消时一并撤回它的请求。 */
  disconnect(session: string): void {
    this.#db.prepare("DELETE FROM sessions WHERE digest = ?").run(digest(session));
    this.#db
      .prepare("DELETE FROM pending_approvals WHERE session_digest = ? AND denied_at IS NULL")
      .run(digest(session));
  }

  close(): void {
    this.#db.close();
  }

  createSession(deviceId: string): string | undefined {
    return createSession(this.#db, deviceId);
  }

  /** 记下设备最近活跃时间，按分钟粒度写入。 */
  touchDevice(deviceId: string): void {
    touchDevice(this.#db, deviceId);
  }
}
