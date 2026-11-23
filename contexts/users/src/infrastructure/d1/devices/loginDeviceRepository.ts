import type {
  DeviceRevocation,
  LoginDevice,
  LoginDeviceRepository,
  LoginInstallation,
} from "../../../domain/devices/loginDevice.types";
import { UserError } from "../../../domain/userError";
import type { UserD1Session } from "../d1.types";

interface DeviceRow {
  device_id: string;
  name: string;
  platform: "ios" | "android";
  system: string;
  generation: number;
  last_seen_at: string;
  current: number;
  revoked_at: string | null;
}

function deviceOf(row: DeviceRow): LoginDevice {
  return {
    deviceId: row.device_id,
    name: row.name,
    platform: row.platform,
    system: row.system,
    generation: row.generation,
    lastSeenAt: row.last_seen_at,
    current: row.current === 1,
    status: row.revoked_at === null ? "active" : "revoking",
  };
}

const PROJECTION = `SELECT d.device_id,d.name,d.platform,d.system,d.generation,d.last_seen_at,d.revoked_at,
  EXISTS(SELECT 1 FROM user_sessions mine WHERE mine.access_token_hash=? AND mine.device_id=d.device_id AND mine.ended_at IS NULL) AS current
  FROM user_login_devices d WHERE d.user_id=? AND (
    (d.revoked_at IS NULL AND EXISTS(SELECT 1 FROM user_sessions active WHERE active.device_id=d.device_id AND active.expires_at>? AND active.ended_at IS NULL))
    OR (d.revoked_at IS NOT NULL AND COALESCE(d.notifications_revoked_generation,-1)<>d.generation))`;

export function createD1LoginDeviceRepository(db: UserD1Session): LoginDeviceRepository {
  return {
    enroll: (userId, tokenHash, installation, now) =>
      enrollDevice(db, userId, tokenHash, installation, now),
    async list(userId, tokenHash, now, cursor) {
      const rows = await db
        .prepare(
          `SELECT * FROM (${PROJECTION}) WHERE (CASE current WHEN 1 THEN '0' ELSE '1' END)||':'||device_id>? ORDER BY current DESC,device_id LIMIT 51`,
        )
        .bind(tokenHash, userId, now, cursor)
        .all<DeviceRow>();
      const page = rows.results.slice(0, 50);
      const last = page.at(-1);
      return {
        items: page.map(deviceOf),
        nextCursor:
          rows.results.length > 50 && last
            ? `${last.current === 1 ? "0" : "1"}:${last.device_id}`
            : null,
      };
    },
    async revoke(userId, deviceId, generation, now) {
      const [, ended] = await db.batch<{ session_id: string }>([
        db
          .prepare(
            `UPDATE user_login_devices SET revoked_at=COALESCE(revoked_at,?),revoked_through_generation=MAX(revoked_through_generation,generation)
          WHERE user_id=? AND device_id=? AND generation=?`,
          )
          .bind(now, userId, deviceId, generation),
        db
          .prepare(
            `UPDATE user_sessions SET ended_at=?,end_reason='revoked' WHERE ended_at IS NULL AND device_id IN(
          SELECT device_id FROM user_login_devices WHERE user_id=? AND device_id=? AND generation=? AND revoked_at IS NOT NULL)
          RETURNING session_id`,
          )
          .bind(now, userId, deviceId, generation),
      ]);
      const revocation = await readRevocation(db, userId, deviceId, generation);
      return revocation
        ? { ...revocation, endedSessionIds: (ended?.results ?? []).map((row) => row.session_id) }
        : null;
    },
    revocation: (userId, deviceId, generation) => readRevocation(db, userId, deviceId, generation),
    async acknowledgeNotifications(userId, deviceId, generation) {
      await db
        .prepare(
          `UPDATE user_login_devices SET notifications_revoked_generation=?
        WHERE user_id=? AND device_id=? AND generation=? AND revoked_at IS NOT NULL`,
        )
        .bind(generation, userId, deviceId, generation)
        .run();
    },
  };
}

async function readRevocation(
  db: UserD1Session,
  userId: string,
  deviceId: string,
  generation: number,
): Promise<DeviceRevocation | null> {
  const row = await db
    .prepare(
      `SELECT installation_id,revoked_at,notifications_revoked_generation FROM user_login_devices
    WHERE user_id=? AND device_id=? AND generation=? AND revoked_at IS NOT NULL`,
    )
    .bind(userId, deviceId, generation)
    .first<{
      installation_id: string;
      revoked_at: string;
      notifications_revoked_generation: number | null;
    }>();
  return row
    ? {
        installationId: row.installation_id,
        revokedAt: row.revoked_at,
        notificationsRevoked: row.notifications_revoked_generation === generation,
      }
    : null;
}

/** 同一批事务可接在会话兑换后；也用于已有会话补登记。 */
export function deviceEnrollmentStatements(
  db: UserD1Session,
  tokenHash: string,
  installation: LoginInstallation,
  now: string,
) {
  return [
    db
      .prepare(
        `INSERT INTO user_login_devices(device_id,user_id,installation_id,name,platform,system,created_at,last_seen_at,login_order)
      SELECT ?,s.user_id,?,?,?,?,?,?,s.login_order FROM user_sessions s WHERE s.access_token_hash=? AND s.expires_at>? AND s.ended_at IS NULL
      AND (s.device_id IS NULL OR s.device_id=(SELECT device_id FROM user_login_devices WHERE user_id=s.user_id AND installation_id=?))
      AND NOT EXISTS(SELECT 1 FROM user_login_devices d WHERE d.user_id=s.user_id AND d.installation_id=? AND d.login_order>s.login_order)
      ON CONFLICT(user_id,installation_id) DO UPDATE SET name=excluded.name,platform=excluded.platform,system=excluded.system,
      last_seen_at=excluded.last_seen_at,revoked_at=NULL,login_order=excluded.login_order,generation=generation+CASE WHEN EXISTS(
        SELECT 1 FROM user_sessions WHERE access_token_hash=? AND device_id=user_login_devices.device_id) THEN 0 ELSE 1 END`,
      )
      .bind(
        crypto.randomUUID(),
        installation.installationId,
        installation.name,
        installation.platform,
        installation.system,
        now,
        now,
        tokenHash,
        now,
        installation.installationId,
        installation.installationId,
        tokenHash,
      ),
    db
      .prepare(
        `UPDATE user_sessions SET ended_at=?,end_reason='revoked' WHERE ended_at IS NULL AND access_token_hash<>? AND device_id=(
      SELECT d.device_id FROM user_login_devices d JOIN user_sessions mine ON mine.user_id=d.user_id
      WHERE mine.access_token_hash=? AND mine.expires_at>? AND mine.ended_at IS NULL AND d.installation_id=? AND mine.login_order>=d.login_order AND (mine.device_id IS NULL OR mine.device_id=d.device_id))`,
      )
      .bind(now, tokenHash, tokenHash, now, installation.installationId),
    db
      .prepare(
        `UPDATE user_sessions SET device_id=(SELECT device_id FROM user_login_devices WHERE user_id=user_sessions.user_id AND installation_id=?)
      WHERE access_token_hash=? AND expires_at>? AND ended_at IS NULL AND NOT EXISTS(SELECT 1 FROM user_login_devices d WHERE d.user_id=user_sessions.user_id AND d.installation_id=? AND d.login_order>user_sessions.login_order) AND (device_id IS NULL OR device_id=(
        SELECT device_id FROM user_login_devices WHERE user_id=user_sessions.user_id AND installation_id=?))`,
      )
      .bind(
        installation.installationId,
        tokenHash,
        now,
        installation.installationId,
        installation.installationId,
      ),
  ];
}

async function enrollDevice(
  db: UserD1Session,
  userId: string,
  tokenHash: string,
  installation: LoginInstallation,
  now: string,
): Promise<LoginDevice> {
  await db.batch(deviceEnrollmentStatements(db, tokenHash, installation, now));
  const row = await db
    .prepare(PROJECTION + " AND d.installation_id=?")
    .bind(tokenHash, userId, now, installation.installationId)
    .first<DeviceRow>();
  if (!row || row.current !== 1) throw new UserError("SESSION_INVALID");
  return deviceOf(row);
}
