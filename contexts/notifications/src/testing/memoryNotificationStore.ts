/* eslint-disable @typescript-eslint/require-await -- 内存替身实现异步端口：同步算完即返回，async 只为对齐端口签名 */
import type {
  NotificationStore,
  PendingReceipt,
  SubscriptionWriteOutcome,
} from "../application/ports";
import { PUSH_KINDS, pushCapacityViolation, type PushKind } from "../domain/pushKinds";
import type { PushDelivery } from "../domain/pushMessages";
import type { PushDevice, PushSubscription, PushTarget } from "../domain/subscriptions";

interface Ticket {
  intent_id: string;
  device_id: string;
  expo_ticket_id: string | null;
  receipt_status: "ok" | "error" | null;
  receipt_error: string | null;
  checked_at: string | null;
}

/**
 * NOTIFICATION_DB 的内存替身：与 D1 仓储同一份语义（容量按 `pushCapacityViolation` 裁决、同 token 接管规则、
 * 逐设备占位唯一、只终结 pending）。所有读写同步完成，不模拟并发交错。`state` 暴露给测试做断言与摆设。
 */
export function createMemoryNotificationStore(
  options: { kinds?: readonly string[] } = {},
): NotificationStore & {
  readonly state: {
    kinds: Set<string>;
    devices: Map<string, PushDevice>;
    subscriptions: Map<string, PushSubscription>;
    deliveries: Map<string, PushDelivery>;
    tickets: Map<string, Ticket>;
  };
} {
  const state = {
    kinds: new Set<string>(options.kinds ?? PUSH_KINDS),
    devices: new Map<string, PushDevice>(),
    subscriptions: new Map<string, PushSubscription>(),
    deliveries: new Map<string, PushDelivery>(),
    tickets: new Map<string, Ticket>(),
  };
  const ticketKey = (intentId: string, deviceId: string) => `${intentId}|${deviceId}`;
  const activeSubscriptions = () =>
    [...state.subscriptions.values()].filter((s) => s.revoked_at === null);
  const liveDevice = (deviceId: string) => {
    const device = state.devices.get(deviceId);
    return device !== undefined && device.disabled_at === null ? device : null;
  };
  const deviceOfInstallation = (installationId: string) =>
    [...state.devices.values()].find((d) => d.installation_id === installationId) ?? null;
  const targetOf = (device: PushDevice, s: PushSubscription): PushTarget => ({
    device_id: device.device_id,
    expo_token: device.expo_token,
    locale: device.locale,
    installation_id: device.installation_id,
    login_device_id: s.login_device_id,
    login_generation: s.login_generation,
  });

  /** 同 D1 的 RELEASABLE_TOKEN_HOLDER：别的设备占着 token，且（已失效 或 活跃订阅全属本人）。 */
  function releasableHolders(token: string, deviceId: string, userId: string): PushDevice[] {
    return [...state.devices.values()].filter(
      (d) =>
        d.expo_token === token &&
        d.device_id !== deviceId &&
        (d.disabled_at !== null ||
          !activeSubscriptions().some((s) => s.device_id === d.device_id && s.user_id !== userId)),
    );
  }
  function deleteDevice(deviceId: string): void {
    state.devices.delete(deviceId);
    for (const [id, s] of state.subscriptions)
      if (s.device_id === deviceId) state.subscriptions.delete(id);
  }

  return {
    state,
    registeredKinds: async () => [...state.kinds],
    deviceByInstallation: async (installationId) => deviceOfInstallation(installationId),
    deviceHasActiveSubscription: async (deviceId) =>
      activeSubscriptions().some((s) => s.device_id === deviceId),
    async tokenClaimable(token, deviceId, userId) {
      const holders = [...state.devices.values()].filter(
        (d) => d.expo_token === token && d.device_id !== deviceId,
      );
      return holders.length === 0 || releasableHolders(token, deviceId, userId).length > 0;
    },
    async fillsUsage(userId) {
      const users = new Set(
        activeSubscriptions()
          .filter((s) => s.kind === "fills" && liveDevice(s.device_id))
          .map((s) => s.user_id),
      );
      return { total: users.size, mine: users.has(userId) };
    },
    async openSubscription(write): Promise<SubscriptionWriteOutcome> {
      // 一个事务：先在快照上算，任一步被拒整批不生效。
      const snapshot = {
        devices: new Map(state.devices),
        subscriptions: new Map([...state.subscriptions].map(([id, s]) => [id, { ...s }] as const)),
      };
      const rollback = (outcome: SubscriptionWriteOutcome) => {
        state.devices = snapshot.devices;
        state.subscriptions = snapshot.subscriptions;
        return outcome;
      };
      for (const holder of releasableHolders(write.token, write.currentDeviceId, write.userId))
        deleteDevice(holder.device_id);
      let device = deviceOfInstallation(write.installationId);
      if (!device) {
        if ([...state.devices.values()].some((d) => d.expo_token === write.token))
          return rollback("conflict");
        device = {
          device_id: crypto.randomUUID(),
          installation_id: write.installationId,
          expo_token: write.token,
          platform: write.platform,
          locale: write.locale,
          disabled_at: null,
          created_at: write.at,
          updated_at: write.at,
        };
        state.devices.set(device.device_id, device);
      } else if (
        device.expo_token === write.token ||
        !activeSubscriptions().some((s) => s.device_id === device?.device_id)
      ) {
        if (
          [...state.devices.values()].some(
            (d) => d.expo_token === write.token && d.device_id !== device?.device_id,
          )
        )
          return rollback("conflict");
        state.devices.set(device.device_id, {
          ...device,
          expo_token: write.token,
          platform: write.platform,
          locale: write.locale,
          disabled_at: null,
          updated_at: write.at,
        });
        device = state.devices.get(device.device_id) ?? device;
      }
      for (const s of activeSubscriptions())
        if (s.user_id === write.userId && s.kind === write.kind && s.device_id === device.device_id)
          s.revoked_at = write.at;
      if (device.expo_token !== write.token) return "ok"; // INSERT…SELECT 选不出行：调用方读不到提交即判被顶替。
      const active = activeSubscriptions();
      const violation = pushCapacityViolation({
        kind: write.kind,
        userId: write.userId,
        deviceId: device.device_id,
        accountsOnDevice: new Set(
          active.filter((s) => s.device_id === device?.device_id).map((s) => s.user_id),
        ),
        devicesOfAccount: new Set(
          active
            .filter((s) => s.user_id === write.userId && liveDevice(s.device_id))
            .map((s) => s.device_id),
        ),
        fillsAccounts: new Set(
          active.filter((s) => s.kind === "fills" && liveDevice(s.device_id)).map((s) => s.user_id),
        ),
      });
      if (violation) return rollback("capacity");
      state.subscriptions.set(write.subscriptionId, {
        subscription_id: write.subscriptionId,
        device_id: device.device_id,
        user_id: write.userId,
        kind: write.kind,
        management_hash: write.managementHash,
        created_at: write.at,
        revoked_at: null,
        login_device_id: write.loginDeviceId,
        login_generation: write.loginGeneration,
      });
      return "ok";
    },
    subscriptionActiveRow: async (id) => state.subscriptions.get(id)?.revoked_at === null,
    subscription: async (id) => {
      const s = state.subscriptions.get(id);
      return s ? { ...s } : null;
    },
    async revokeSubscription(id, at) {
      const s = state.subscriptions.get(id);
      if (s && s.revoked_at === null) s.revoked_at = at;
    },
    async updateDevice({ deviceId, userId, token, locale, at }) {
      const device = state.devices.get(deviceId);
      if (token !== undefined) {
        for (const holder of releasableHolders(token, deviceId, userId))
          deleteDevice(holder.device_id);
        if (
          [...state.devices.values()].some(
            (d) => d.expo_token === token && d.device_id !== deviceId,
          )
        )
          return "conflict";
        if (device && device.expo_token !== token)
          Object.assign(device, { expo_token: token, disabled_at: null, updated_at: at });
      }
      if (locale !== undefined && device) device.locale = locale;
      return "ok";
    },
    async rotateCredential(id, oldHash, newHash) {
      const s = state.subscriptions.get(id);
      if (!s || s.revoked_at !== null || s.management_hash !== oldHash) return false;
      s.management_hash = newHash;
      return true;
    },
    async revokeInstallationSubscriptions({ userId, installationId, generation, at }) {
      const device = deviceOfInstallation(installationId);
      for (const s of state.subscriptions.values())
        if (
          s.user_id === userId &&
          s.device_id === device?.device_id &&
          (s.login_generation === null || s.login_generation <= generation)
        )
          s.revoked_at ??= at;
    },
    async device(deviceId) {
      const d = state.devices.get(deviceId);
      return d ? { disabled_at: d.disabled_at, installation_id: d.installation_id } : null;
    },
    countActiveSubscriptions: async (userId, kind) =>
      activeSubscriptions().filter(
        (s) => s.user_id === userId && s.kind === kind && liveDevice(s.device_id),
      ).length,
    async fillOwners() {
      const owners = new Map<string, string>();
      for (const s of activeSubscriptions())
        if (s.kind === "fills" && liveDevice(s.device_id)) {
          const current = owners.get(s.user_id);
          if (current === undefined || s.created_at < current) owners.set(s.user_id, s.created_at);
        }
      return [...owners].map(([user_id, enabled_at]) => ({ user_id, enabled_at }));
    },
    async acceptDelivery(row) {
      if (!state.kinds.has(row.kind)) throw new Error("FOREIGN KEY constraint failed");
      if (!state.deliveries.has(row.intent_id))
        state.deliveries.set(row.intent_id, { ...row, status: "pending", attempted_at: null });
    },
    pendingDelivery: async (intentId) => {
      const d = state.deliveries.get(intentId);
      return d?.status === "pending" ? { ...d } : null;
    },
    async finishDelivery(intentId, status, at) {
      const d = state.deliveries.get(intentId);
      if (d?.status === "pending") Object.assign(d, { status, attempted_at: at });
    },
    async touchDelivery(intentId, at) {
      const d = state.deliveries.get(intentId);
      if (d) d.attempted_at = at;
    },
    async subscriptionTargets(userId, kind: PushKind, occurredAt) {
      const targets: PushTarget[] = [];
      for (const s of activeSubscriptions()) {
        const device = liveDevice(s.device_id);
        if (
          device &&
          s.user_id === userId &&
          s.kind === kind &&
          (occurredAt === null || s.created_at <= occurredAt)
        )
          targets.push(targetOf(device, s));
      }
      return targets;
    },
    async loginDeviceTargets(userId, loginDevices) {
      return activeSubscriptions()
        .filter(
          (s) =>
            s.user_id === userId &&
            s.login_device_id !== null &&
            loginDevices.includes(s.login_device_id) &&
            liveDevice(s.device_id),
        )
        .sort((a, b) => (b.login_generation ?? 0) - (a.login_generation ?? 0))
        .flatMap((s) => {
          const device = liveDevice(s.device_id);
          return device ? [targetOf(device, s)] : [];
        });
    },
    async claimTicket(intentId, deviceId) {
      const key = ticketKey(intentId, deviceId);
      if (state.tickets.has(key)) return false;
      state.tickets.set(key, {
        intent_id: intentId,
        device_id: deviceId,
        expo_ticket_id: null,
        receipt_status: null,
        receipt_error: null,
        checked_at: null,
      });
      return true;
    },
    async recordTicket(intentId, deviceId, ticket) {
      const t = state.tickets.get(ticketKey(intentId, deviceId));
      if (t) t.expo_ticket_id = ticket;
    },
    async releaseTicket(intentId, deviceId) {
      state.tickets.delete(ticketKey(intentId, deviceId));
    },
    async failTicket(intentId, deviceId, reason, at) {
      const t = state.tickets.get(ticketKey(intentId, deviceId));
      if (t) Object.assign(t, { receipt_status: "error", receipt_error: reason, checked_at: at });
    },
    async disableDeviceToken(deviceId, token, at) {
      const d = state.devices.get(deviceId);
      if (d && d.expo_token === token && d.disabled_at === null) d.disabled_at = at;
    },
    async pendingReceipts(attemptedBefore, limit) {
      const rows: PendingReceipt[] = [];
      for (const t of state.tickets.values()) {
        const d = state.deliveries.get(t.intent_id);
        if (
          t.expo_ticket_id !== null &&
          t.checked_at === null &&
          d?.attempted_at != null &&
          d.attempted_at <= attemptedBefore
        )
          rows.push({
            intent_id: t.intent_id,
            device_id: t.device_id,
            expo_ticket_id: t.expo_ticket_id,
            attempted_at: d.attempted_at,
          });
      }
      return rows.slice(0, limit);
    },
    async recordReceipt(intentId, deviceId, error, at) {
      const t = state.tickets.get(ticketKey(intentId, deviceId));
      if (t)
        Object.assign(t, {
          receipt_status: error === null ? "ok" : "error",
          receipt_error: error,
          checked_at: at,
        });
    },
    async disableDeviceSince(deviceId, attemptedAt, at) {
      const d = state.devices.get(deviceId);
      if (d && d.disabled_at === null && d.updated_at <= attemptedAt) d.disabled_at = at;
    },
    async stuckDeliveries(createdBefore, limit) {
      return [...state.deliveries.values()]
        .filter((d) => d.status === "pending" && d.created_at < createdBefore)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .slice(0, limit)
        .map((d) => d.intent_id);
    },
    async purge({ deliveriesBefore, revokedBefore, disabledBefore }) {
      for (const [id, d] of state.deliveries)
        if (d.created_at < deliveriesBefore) {
          state.deliveries.delete(id);
          for (const [key, t] of state.tickets) if (t.intent_id === id) state.tickets.delete(key);
        }
      for (const [id, s] of state.subscriptions)
        if (s.revoked_at !== null && s.revoked_at < revokedBefore) state.subscriptions.delete(id);
      for (const d of [...state.devices.values()])
        if (d.disabled_at !== null && d.disabled_at < disabledBefore) deleteDevice(d.device_id);
    },
    async conversationBadgeUsers(deviceId) {
      return [
        ...new Set(
          activeSubscriptions()
            .filter(
              (s) =>
                s.device_id === deviceId &&
                ["dm", "group_mention", "group_reply", "group_digest"].includes(s.kind),
            )
            .map((s) => s.user_id),
        ),
      ];
    },
    async dmDevices(userId) {
      return activeSubscriptions().flatMap((s) => {
        const device = liveDevice(s.device_id);
        return device && s.user_id === userId && s.kind === "dm"
          ? [
              {
                device_id: device.device_id,
                expo_token: device.expo_token,
                platform: device.platform,
                installation_id: device.installation_id,
                login_device_id: s.login_device_id,
                login_generation: s.login_generation,
              },
            ]
          : [];
      });
    },
  };
}
/* eslint-enable @typescript-eslint/require-await -- 文件内替身到此结束 */
