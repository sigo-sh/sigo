import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SESSION_LIFETIME_SECONDS: number = 8 * 60 * 60;
const INVITATION_LIFETIME_MS = 10 * 60 * 1000;

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class AccessStore {
  readonly #db: DatabaseSync;

  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if ((statSync(directory).mode & 0o077) !== 0) {
      throw new Error("The Herdbeat state directory must be private (mode 0700).");
    }
    this.#db = new DatabaseSync(join(directory, "access.sqlite"));
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS invites (digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id), expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS used_grants (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS revoked_devices (id TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL);
    `);
  }

  createInvitation(): string {
    const token = newToken();
    const now = Date.now();
    this.#db.prepare("DELETE FROM invites WHERE expires_at <= ?").run(now);
    this.#db
      .prepare("INSERT INTO invites VALUES (?, ?)")
      .run(digest(token), now + INVITATION_LIFETIME_MS);
    return token;
  }

  redeem(invitation: string, deviceId: string): string | undefined {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.#db
        .prepare("DELETE FROM invites WHERE digest = ? AND expires_at > ?")
        .run(digest(invitation), Date.now());
      let session: string | undefined;
      if (result.changes === 1) {
        // 本机签发的邀请是所有者的明确操作，可以重新信任此前撤销过的设备。
        this.#db.prepare("DELETE FROM revoked_devices WHERE id = ?").run(deviceId);
        this.#db.prepare("INSERT OR IGNORE INTO devices VALUES (?)").run(deviceId);
        session = this.createSession(deviceId);
      }
      this.#db.exec("COMMIT");
      return session;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * 兑换 BootstrapGrant：记下已用 jti、信任设备、建 AccessSession 在同一事务里。
   * jti 已用过返回 "replayed"，设备被本机撤销过返回 "revoked"（账号代签不能推翻本机的撤销）。
   */
  redeemGrant(
    grant: { jti: string; expiresAt: number },
    deviceId: string,
  ): { session: string } | "replayed" | "revoked" {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const now = Date.now();
      this.#db.prepare("DELETE FROM used_grants WHERE expires_at <= ?").run(now);
      let result: { session: string } | "replayed" | "revoked";
      if (this.#db.prepare("SELECT 1 FROM revoked_devices WHERE id = ?").get(deviceId)) {
        result = "revoked";
      } else if (
        this.#db
          .prepare("INSERT OR IGNORE INTO used_grants VALUES (?, ?)")
          .run(grant.jti, grant.expiresAt).changes !== 1
      ) {
        result = "replayed";
      } else {
        this.#db.prepare("INSERT OR IGNORE INTO devices VALUES (?)").run(deviceId);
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

  trustedDeviceIds(): string[] {
    return this.#db
      .prepare("SELECT id FROM devices ORDER BY id")
      .all()
      .flatMap(({ id }) => (typeof id === "string" ? [id] : []));
  }

  revokeDevice(deviceId: string): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db.prepare("DELETE FROM sessions WHERE device_id = ?").run(deviceId);
      this.#db.prepare("DELETE FROM devices WHERE id = ?").run(deviceId);
      this.#db
        .prepare("INSERT OR REPLACE INTO revoked_devices VALUES (?, ?)")
        .run(deviceId, Date.now());
      this.#db.exec("COMMIT");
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

  disconnect(session: string): void {
    this.#db.prepare("DELETE FROM sessions WHERE digest = ?").run(digest(session));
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
    return inserted.changes === 1 ? session : undefined;
  }
}
