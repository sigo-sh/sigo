import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  accessPolicySchema,
  ADD_DEVICE_TICKET_LIFETIME_MS,
  APPROVAL_LIFETIME_MS,
  deviceAdditionSchema,
  deviceKindSchema,
  type AccessPolicy,
  type ApprovalStatus,
  type DeviceAddition,
  type DeviceLabel,
  type PendingApproval,
  type TicketStatus,
} from "../contract.ts";

export const SESSION_LIFETIME_SECONDS: number = 8 * 60 * 60;
/** 已拒绝或过期的批准请求再保留一小时，等待中的设备据此看到「已拒绝」或「已过期」。 */
const APPROVAL_RETENTION_MS = 60 * 60 * 1000;
/** 过期或已兑换的 ticket 再保留一小时，桌面据此显示「已连接」或「已过期」。 */
const TICKET_RETENTION_MS = 60 * 60 * 1000;
/** 最近活跃时间的写入粒度：同一设备一分钟内的多次请求只写一次。 */
const ACTIVITY_RESOLUTION_MS = 60 * 1000;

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

/** 旧版本机配对加入的设备在 added_via 里的取值；启动时清理。 */
const LEGACY_ADDITION = "invite";

/** 旧库的 devices 只有 id：补上名称、类型、添加方式与时间、最近活跃、是否已确认。旧行视为已确认。 */
const DEVICE_COLUMNS = {
  name: "name TEXT",
  kind: "kind TEXT",
  added_via: `added_via TEXT NOT NULL DEFAULT '${LEGACY_ADDITION}'`,
  added_at: "added_at INTEGER",
  last_active_at: "last_active_at INTEGER",
  confirmed: "confirmed INTEGER NOT NULL DEFAULT 1",
} as const;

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

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * 撤销设备时要在同一事务里一并删除的、其他 context 按设备登记的行（例如推送登记）。
 * 那张表在同一状态目录的另一个 SQLite 文件里：AccessStore 以 `name` 附加该文件，
 * 撤销事务里执行 `DELETE FROM <name>.<table> WHERE <column> = 设备标识`（表还没建时跳过）。
 * 两个文件都是回滚日志模式，SQLite 用超级日志保证跨文件提交原子。
 */
export interface RevocationCascade {
  name: string;
  file: string;
  table: string;
  column: string;
}

const IDENTIFIER = /^[a-z_]+$/;

export class AccessStore {
  readonly #db: DatabaseSync;
  readonly #cascades: readonly RevocationCascade[];

  constructor(directory: string, cascades: readonly RevocationCascade[] = []) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if ((statSync(directory).mode & 0o077) !== 0) {
      throw new Error("The Herdbeat state directory must be private (mode 0700).");
    }
    this.#db = new DatabaseSync(join(directory, "access.sqlite"));
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id), expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS used_grants (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS revoked_devices (id TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS access_policy (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1), policy TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pending_approvals (
        device_id TEXT PRIMARY KEY, session_digest TEXT NOT NULL UNIQUE, name TEXT, kind TEXT,
        code TEXT NOT NULL, requested_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, denied_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS add_device_tickets (
        digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, redeemed_at INTEGER, device_id TEXT
      );
    `);
    for (const { name, table, column } of cascades) {
      if (![name, table, column].every((part) => IDENTIFIER.test(part)) || name === "main")
        throw new Error("Invalid revocation cascade.");
    }
    this.#cascades = cascades;
    for (const { name, file } of cascades) {
      this.#db.prepare(`ATTACH DATABASE ? AS ${name}`).run(join(directory, file));
    }
    const existing = new Set(
      this.#db
        .prepare("PRAGMA table_info(devices)")
        .all()
        .map(({ name }) => name),
    );
    for (const [column, definition] of Object.entries(DEVICE_COLUMNS)) {
      if (!existing.has(column)) this.#db.exec(`ALTER TABLE devices ADD COLUMN ${definition}`);
    }
    // 旧版本机配对留下的数据：配对表直接删；那样加入的设备，设备钥所在的本机直连入口已经不存在，
    // 连同会话一起清掉（之后它们经账号重新接入）。
    this.#db.exec(`
      DROP TABLE IF EXISTS invites;
      DELETE FROM sessions WHERE device_id IN (SELECT id FROM devices WHERE added_via = '${LEGACY_ADDITION}');
      DELETE FROM devices WHERE added_via = '${LEGACY_ADDITION}';
    `);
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
    this.#db.exec("BEGIN IMMEDIATE");
    try {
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
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /** 签发 AddDeviceTicket：只存摘要，5 分钟内有效。顺手清掉过期超过一小时的旧 ticket。 */
  issueTicket(): { ticket: string; expiresAt: number } {
    const ticket = newToken();
    const now = Date.now();
    const expiresAt = now + ADD_DEVICE_TICKET_LIFETIME_MS;
    this.#db
      .prepare("DELETE FROM add_device_tickets WHERE expires_at <= ?")
      .run(now - TICKET_RETENTION_MS);
    this.#db
      .prepare("INSERT INTO add_device_tickets VALUES (?, ?, NULL, NULL)")
      .run(digest(ticket), expiresAt);
    return { ticket, expiresAt };
  }

  /**
   * 兑换 AddDeviceTicket（等同已批准）：同一事务里消费 ticket、把设备登记为已确认的受信设备
   * （已受信的设备改为已确认），撤回它可能在等的批准请求，并建 AccessSession。
   * ticket 不存在、已用过或已过期返回 "invalid"；设备被本机撤销过返回 "revoked"，ticket 不消耗。
   */
  redeemTicket(
    ticket: string,
    deviceId: string,
    label: DeviceLabel | undefined,
  ): { session: string } | "invalid" | "revoked" {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const now = Date.now();
      let result: { session: string } | "invalid" | "revoked";
      if (
        !this.#db
          .prepare(
            "SELECT 1 FROM add_device_tickets WHERE digest = ? AND redeemed_at IS NULL AND expires_at > ?",
          )
          .get(digest(ticket), now)
      ) {
        result = "invalid";
      } else if (this.#db.prepare("SELECT 1 FROM revoked_devices WHERE id = ?").get(deviceId)) {
        result = "revoked";
      } else {
        this.#db
          .prepare("UPDATE add_device_tickets SET redeemed_at = ?, device_id = ? WHERE digest = ?")
          .run(now, deviceId, digest(ticket));
        const inserted = this.#db
          .prepare(
            "INSERT OR IGNORE INTO devices (id, name, kind, added_via, added_at, confirmed) VALUES (?, ?, ?, 'ticket', ?, 1)",
          )
          .run(deviceId, label?.name ?? null, label?.kind ?? null, now);
        if (inserted.changes === 0)
          this.#db.prepare("UPDATE devices SET confirmed = 1 WHERE id = ?").run(deviceId);
        this.#db
          .prepare("DELETE FROM pending_approvals WHERE device_id = ? AND denied_at IS NULL")
          .run(deviceId);
        const session = this.createSession(deviceId);
        if (!session) throw new Error("Could not create an access session.");
        result = { session };
      }
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /** 本机查看 ticket：等待中、已被哪台设备兑换、或已过期（查不到也算过期）。 */
  ticketStatus(ticket: string): TicketStatus {
    const row = this.#db
      .prepare(
        "SELECT t.expires_at, t.redeemed_at, d.name, d.kind FROM add_device_tickets t LEFT JOIN devices d ON d.id = t.device_id WHERE t.digest = ?",
      )
      .get(digest(ticket));
    if (typeof row?.redeemed_at === "number") {
      const kind = deviceKindSchema.safeParse(row.kind);
      return {
        state: "redeemed",
        device: {
          name: typeof row.name === "string" ? row.name : null,
          kind: kind.success ? kind.data : null,
        },
      };
    }
    if (typeof row?.expires_at === "number" && row.expires_at > Date.now())
      return { state: "waiting", expiresAt: row.expires_at };
    return { state: "expired" };
  }

  /** 作废尚未兑换的 ticket（关掉二维码、换新码时）。 */
  cancelTicket(ticket: string): void {
    this.#db
      .prepare(
        "UPDATE add_device_tickets SET expires_at = ? WHERE digest = ? AND redeemed_at IS NULL",
      )
      .run(Date.now(), digest(ticket));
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
    this.#db.exec("BEGIN IMMEDIATE");
    try {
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
      this.#db.exec("COMMIT");
      return approved;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * 拒绝：同一事务里把请求标为已拒绝（等待中的设备据此显示「已拒绝」），并记入撤销表，
   * 账号再代签也不能让它进来。请求不存在、已过期或已处理时返回 false。
   */
  deny(deviceId: string): boolean {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const now = Date.now();
      const denied =
        this.#db
          .prepare(
            "UPDATE pending_approvals SET denied_at = ? WHERE device_id = ? AND denied_at IS NULL AND expires_at > ?",
          )
          .run(now, deviceId, now).changes === 1;
      if (denied)
        this.#db.prepare("INSERT OR REPLACE INTO revoked_devices VALUES (?, ?)").run(deviceId, now);
      this.#db.exec("COMMIT");
      return denied;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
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

  /** 记下设备最近活跃时间，按分钟粒度写入。 */
  touchDevice(deviceId: string): void {
    const now = Date.now();
    this.#db
      .prepare(
        "UPDATE devices SET last_active_at = ? WHERE id = ? AND (last_active_at IS NULL OR last_active_at <= ?)",
      )
      .run(now, deviceId, now - ACTIVITY_RESOLUTION_MS);
  }

  /**
   * 撤销设备：同一事务里删全部会话、删设备、记入撤销表，并删除附加库里按设备登记的行（推送登记）。
   * 设备本不受信时返回 false（仍记撤销）。
   */
  revokeDevice(deviceId: string): boolean {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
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
      this.#db.exec("COMMIT");
      return removed;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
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
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const restored =
        this.#db.prepare("DELETE FROM revoked_devices WHERE id = ?").run(deviceId).changes === 1;
      this.#db
        .prepare("DELETE FROM pending_approvals WHERE device_id = ? AND denied_at IS NOT NULL")
        .run(deviceId);
      this.#db.exec("COMMIT");
      return restored;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  sessionDevice(session: string): string | undefined {
    const deviceId = this.#db
      .prepare("SELECT device_id FROM sessions WHERE digest = ? AND expires_at > ?")
      .get(digest(session), Date.now())?.device_id;
    return typeof deviceId === "string" ? deviceId : undefined;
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
    const session = newToken();
    const now = Date.now();
    this.#db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
    const inserted = this.#db
      .prepare("INSERT INTO sessions SELECT ?, id, ? FROM devices WHERE id = ?")
      .run(digest(session), now + SESSION_LIFETIME_SECONDS * 1000, deviceId);
    if (inserted.changes !== 1) return undefined;
    this.touchDevice(deviceId);
    return session;
  }
}
