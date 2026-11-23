// NOTIFICATION_DB 的 D1 仓储：推送的全部原始 SQL 住这里（ADR-0330 §1 / §5）。容量的最终裁决是库里的三个触发器
//（apps/server/migrations/0001_baseline.sql），整批写被拒时整批回滚；这里把拒绝映射成 `capacity` / `conflict`。
import type {
  NotificationStore,
  OpenSubscriptionWrite,
  PendingReceipt,
  SubscriptionWriteOutcome,
} from "../../application/ports";
import type { PushDelivery } from "../../domain/pushMessages";
import type {
  ConversationDevice,
  PushDevice,
  PushSubscription,
  PushTarget,
} from "../../domain/subscriptions";

/** D1 的结构子集（`D1DatabaseSession` 可直接传入），本包因此不依赖 `@cloudflare/workers-types`。 */
export interface NotificationD1Statement {
  bind(...values: unknown[]): NotificationD1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ readonly results: T[] }>;
  run(): Promise<{ readonly meta: { readonly changes: number } }>;
}
export interface NotificationD1Session {
  prepare(sql: string): NotificationD1Statement;
  batch(statements: NotificationD1Statement[]): Promise<unknown>;
}

/**
 * 同一 Expo token 只属于一个安装：别的设备行占着这个 token 时，只有它已被 Expo 判失效、或它上面的活跃订阅全属于发起方本人，
 * 才允许接管（连同订阅删掉旧行）。
 */
const RELEASABLE_TOKEN_HOLDER = `expo_token=? AND device_id<>? AND (disabled_at IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM push_subscriptions s WHERE s.device_id=push_devices.device_id AND s.revoked_at IS NULL AND s.user_id<>?))`;

const TARGET_COLUMNS =
  "d.device_id, d.expo_token, d.locale, d.installation_id, s.login_device_id, s.login_generation";

function writeRejection(error: unknown): SubscriptionWriteOutcome | null {
  const text = error instanceof Error ? String(error) : "";
  if (/push \w+ capacity/.test(text)) return "capacity";
  if (/UNIQUE constraint/.test(text)) return "conflict";
  return null;
}

export function createD1NotificationStore(db: NotificationD1Session): NotificationStore {
  return {
    async registeredKinds() {
      const { results } = await db.prepare("SELECT kind FROM push_kinds").all<{ kind: string }>();
      return results.map((row) => row.kind);
    },

    deviceByInstallation: (installationId) =>
      db
        .prepare("SELECT * FROM push_devices WHERE installation_id=?")
        .bind(installationId)
        .first<PushDevice>(),

    async deviceHasActiveSubscription(deviceId) {
      return (
        (await db
          .prepare("SELECT 1 FROM push_subscriptions WHERE device_id=? AND revoked_at IS NULL")
          .bind(deviceId)
          .first()) !== null
      );
    },

    async tokenClaimable(token, deviceId, userId) {
      const holder = await db
        .prepare("SELECT device_id FROM push_devices WHERE expo_token=? AND device_id<>?")
        .bind(token, deviceId)
        .first();
      if (!holder) return true;
      return (
        (await db
          .prepare(`SELECT 1 FROM push_devices WHERE ${RELEASABLE_TOKEN_HOLDER}`)
          .bind(token, deviceId, userId)
          .first()) !== null
      );
    },

    async fillsUsage(userId) {
      const row = await db
        .prepare(
          `SELECT COUNT(DISTINCT s.user_id) AS total,
          SUM(CASE WHEN s.user_id=? THEN 1 ELSE 0 END) AS mine
        FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
        WHERE s.kind='fills' AND s.revoked_at IS NULL AND d.disabled_at IS NULL`,
        )
        .bind(userId)
        .first<{ total: number; mine: number | null }>();
      return { total: row?.total ?? 0, mine: !!row?.mine };
    },

    async openSubscription(write: OpenSubscriptionWrite) {
      try {
        await db.batch([
          db
            .prepare(`DELETE FROM push_devices WHERE ${RELEASABLE_TOKEN_HOLDER}`)
            .bind(write.token, write.currentDeviceId, write.userId),
          db
            .prepare(
              `INSERT INTO push_devices(device_id,installation_id,expo_token,platform,locale,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(installation_id) DO UPDATE SET expo_token=excluded.expo_token,
            platform=excluded.platform, locale=excluded.locale, disabled_at=NULL, updated_at=excluded.updated_at
          WHERE push_devices.expo_token=excluded.expo_token
            OR NOT EXISTS (SELECT 1 FROM push_subscriptions WHERE device_id=push_devices.device_id AND revoked_at IS NULL)`,
            )
            .bind(
              crypto.randomUUID(),
              write.installationId,
              write.token,
              write.platform,
              write.locale,
              write.at,
              write.at,
            ),
          db
            .prepare(
              `UPDATE push_subscriptions SET revoked_at=? WHERE revoked_at IS NULL AND user_id=? AND kind=?
          AND device_id=(SELECT device_id FROM push_devices WHERE installation_id=?)`,
            )
            .bind(write.at, write.userId, write.kind, write.installationId),
          db
            .prepare(
              `INSERT INTO push_subscriptions(subscription_id,device_id,user_id,kind,management_hash,created_at,login_device_id,login_generation)
          SELECT ?,device_id,?,?,?,?,?,? FROM push_devices WHERE installation_id=? AND expo_token=?`,
            )
            .bind(
              write.subscriptionId,
              write.userId,
              write.kind,
              write.managementHash,
              write.at,
              write.loginDeviceId,
              write.loginGeneration,
              write.installationId,
              write.token,
            ),
        ]);
        return "ok";
      } catch (error) {
        const rejection = writeRejection(error);
        if (rejection) return rejection;
        throw error;
      }
    },

    async subscriptionActiveRow(subscriptionId) {
      return (
        (await db
          .prepare(
            "SELECT 1 FROM push_subscriptions WHERE subscription_id=? AND revoked_at IS NULL",
          )
          .bind(subscriptionId)
          .first()) !== null
      );
    },

    subscription: (subscriptionId) =>
      db
        .prepare("SELECT * FROM push_subscriptions WHERE subscription_id=?")
        .bind(subscriptionId)
        .first<PushSubscription>(),

    async revokeSubscription(subscriptionId, at) {
      await db
        .prepare(
          "UPDATE push_subscriptions SET revoked_at=? WHERE subscription_id=? AND revoked_at IS NULL",
        )
        .bind(at, subscriptionId)
        .run();
    },

    async updateDevice({ deviceId, userId, token, locale, at }) {
      const statements: NotificationD1Statement[] = [];
      if (token !== undefined)
        statements.push(
          db
            .prepare(`DELETE FROM push_devices WHERE ${RELEASABLE_TOKEN_HOLDER}`)
            .bind(token, deviceId, userId),
          // 新 token 可能已重新可达：清掉 DeviceNotRegistered 的停用标记。
          db
            .prepare(
              "UPDATE push_devices SET expo_token=?,disabled_at=NULL,updated_at=? WHERE device_id=? AND expo_token<>?",
            )
            .bind(token, at, deviceId, token),
        );
      if (locale !== undefined)
        statements.push(
          db.prepare("UPDATE push_devices SET locale=? WHERE device_id=?").bind(locale, deviceId),
        );
      try {
        await db.batch(statements);
        return "ok";
      } catch (error) {
        if (writeRejection(error) === "conflict") return "conflict";
        throw error;
      }
    },

    async rotateCredential(subscriptionId, oldHash, newHash) {
      const result = await db
        .prepare(
          "UPDATE push_subscriptions SET management_hash=? WHERE subscription_id=? AND revoked_at IS NULL AND management_hash=?",
        )
        .bind(newHash, subscriptionId, oldHash)
        .run();
      return result.meta.changes === 1;
    },

    async revokeInstallationSubscriptions({ userId, installationId, generation, at }) {
      await db
        .prepare(
          `UPDATE push_subscriptions SET revoked_at=COALESCE(revoked_at,?)
    WHERE user_id=? AND (login_generation IS NULL OR login_generation<=?) AND device_id IN(SELECT device_id FROM push_devices WHERE installation_id=?)`,
        )
        .bind(at, userId, generation, installationId)
        .run();
    },

    device: (deviceId) =>
      db
        .prepare("SELECT disabled_at,installation_id FROM push_devices WHERE device_id=?")
        .bind(deviceId)
        .first<{ disabled_at: string | null; installation_id: string }>(),

    async countActiveSubscriptions(userId, kind) {
      const row = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
      WHERE s.user_id=? AND s.kind=? AND s.revoked_at IS NULL AND d.disabled_at IS NULL`,
        )
        .bind(userId, kind)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },

    async fillOwners() {
      const { results } = await db
        .prepare(
          `SELECT s.user_id, MIN(s.created_at) AS enabled_at FROM push_subscriptions s
          JOIN push_devices d ON d.device_id=s.device_id
          WHERE s.kind='fills' AND s.revoked_at IS NULL AND d.disabled_at IS NULL GROUP BY s.user_id`,
        )
        .all<{ user_id: string; enabled_at: string }>();
      return results;
    },

    async acceptDelivery(row) {
      await db
        .prepare(
          `INSERT INTO push_deliveries(intent_id,user_id,kind,payload_json,expires_at,created_at)
      VALUES (?,?,?,?,?,?) ON CONFLICT(intent_id) DO NOTHING`,
        )
        .bind(
          row.intent_id,
          row.user_id,
          row.kind,
          row.payload_json,
          row.expires_at,
          row.created_at,
        )
        .run();
    },

    pendingDelivery: (intentId) =>
      db
        .prepare("SELECT * FROM push_deliveries WHERE intent_id=? AND status='pending'")
        .bind(intentId)
        .first<PushDelivery>(),

    async finishDelivery(intentId, status, at) {
      await db
        .prepare(
          "UPDATE push_deliveries SET status=?,attempted_at=? WHERE intent_id=? AND status='pending'",
        )
        .bind(status, at, intentId)
        .run();
    },

    async touchDelivery(intentId, at) {
      await db
        .prepare("UPDATE push_deliveries SET attempted_at=? WHERE intent_id=?")
        .bind(at, intentId)
        .run();
    },

    async subscriptionTargets(userId, kind, occurredAt) {
      const { results } = await db
        .prepare(
          `SELECT ${TARGET_COLUMNS} FROM push_subscriptions s
        JOIN push_devices d ON d.device_id=s.device_id
        WHERE s.user_id=? AND s.kind=? AND s.revoked_at IS NULL AND d.disabled_at IS NULL
        AND (? IS NULL OR s.created_at<=?)`,
        )
        .bind(userId, kind, occurredAt, occurredAt)
        .all<PushTarget>();
      return results;
    },

    async loginDeviceTargets(userId, loginDevices) {
      const { results } = await db
        .prepare(
          `SELECT ${TARGET_COLUMNS}
        FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
        WHERE s.user_id=? AND s.revoked_at IS NULL AND d.disabled_at IS NULL
        AND s.login_device_id IN (${loginDevices.map(() => "?").join(",")})
        ORDER BY s.login_generation DESC`,
        )
        .bind(userId, ...loginDevices)
        .all<PushTarget>();
      return results;
    },

    async claimTicket(intentId, deviceId) {
      return (
        (await db
          .prepare(
            "INSERT INTO push_delivery_tickets(intent_id,device_id) VALUES (?,?) ON CONFLICT DO NOTHING RETURNING device_id",
          )
          .bind(intentId, deviceId)
          .first()) !== null
      );
    },

    async recordTicket(intentId, deviceId, ticket) {
      await db
        .prepare(
          "UPDATE push_delivery_tickets SET expo_ticket_id=? WHERE intent_id=? AND device_id=?",
        )
        .bind(ticket, intentId, deviceId)
        .run();
    },

    async releaseTicket(intentId, deviceId) {
      await db
        .prepare("DELETE FROM push_delivery_tickets WHERE intent_id=? AND device_id=?")
        .bind(intentId, deviceId)
        .run();
    },

    async failTicket(intentId, deviceId, reason, at) {
      await db
        .prepare(
          "UPDATE push_delivery_tickets SET receipt_status='error',receipt_error=?,checked_at=? WHERE intent_id=? AND device_id=?",
        )
        .bind(reason, at, intentId, deviceId)
        .run();
    },

    async disableDeviceToken(deviceId, token, at) {
      await db
        .prepare(
          "UPDATE push_devices SET disabled_at=? WHERE device_id=? AND expo_token=? AND disabled_at IS NULL",
        )
        .bind(at, deviceId, token)
        .run();
    },

    async pendingReceipts(attemptedBefore, limit) {
      const { results } = await db
        .prepare(
          `SELECT t.intent_id, t.device_id, t.expo_ticket_id, d.attempted_at FROM push_delivery_tickets t
        JOIN push_deliveries d ON d.intent_id=t.intent_id
        WHERE t.expo_ticket_id IS NOT NULL AND t.checked_at IS NULL AND d.attempted_at<=? LIMIT ?`,
        )
        .bind(attemptedBefore, limit)
        .all<PendingReceipt>();
      return results;
    },

    async recordReceipt(intentId, deviceId, error, at) {
      await db
        .prepare(
          "UPDATE push_delivery_tickets SET receipt_status=?,receipt_error=?,checked_at=? WHERE intent_id=? AND device_id=?",
        )
        .bind(error === null ? "ok" : "error", error, at, intentId, deviceId)
        .run();
    },

    async disableDeviceSince(deviceId, attemptedAt, at) {
      await db
        .prepare(
          "UPDATE push_devices SET disabled_at=? WHERE device_id=? AND disabled_at IS NULL AND updated_at<=?",
        )
        .bind(at, deviceId, attemptedAt)
        .run();
    },

    async stuckDeliveries(createdBefore, limit) {
      const { results } = await db
        .prepare(
          "SELECT intent_id FROM push_deliveries WHERE status='pending' AND created_at<? ORDER BY created_at LIMIT ?",
        )
        .bind(createdBefore, limit)
        .all<{ intent_id: string }>();
      return results.map((row) => row.intent_id);
    },

    async purge({ deliveriesBefore, revokedBefore, disabledBefore }) {
      await db.batch([
        db.prepare("DELETE FROM push_deliveries WHERE created_at<?").bind(deliveriesBefore),
        db.prepare("DELETE FROM push_subscriptions WHERE revoked_at<?").bind(revokedBefore),
        db.prepare("DELETE FROM push_devices WHERE disabled_at<?").bind(disabledBefore),
      ]);
    },

    async conversationBadgeUsers(deviceId) {
      const { results } = await db
        .prepare(
          "SELECT DISTINCT user_id FROM push_subscriptions WHERE device_id=? AND kind IN ('dm','group_mention','group_reply','group_digest') AND revoked_at IS NULL",
        )
        .bind(deviceId)
        .all<{ user_id: string }>();
      return results.map((row) => row.user_id);
    },

    async dmDevices(userId) {
      const { results } = await db
        .prepare(
          `SELECT d.device_id, d.expo_token, d.platform, d.installation_id, s.login_device_id, s.login_generation
        FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
        WHERE s.user_id=? AND s.kind='dm' AND s.revoked_at IS NULL AND d.disabled_at IS NULL`,
        )
        .bind(userId)
        .all<ConversationDevice>();
      return results;
    },
  };
}
