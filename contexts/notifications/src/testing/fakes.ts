/* eslint-disable @typescript-eslint/require-await -- 内存替身实现异步端口：同步算完即返回，async 只为对齐端口签名 */
import type {
  ConversationPushSource,
  ExpoPushGateway,
  ExpoReceipt,
  ExpoSendResult,
  InstallationLogin,
  NotificationUsers,
  PushUserCard,
} from "../application/ports";
import type { ExpoMessage } from "../domain/pushMessages";

/**
 * 假 Expo：记下每条提交，默认全受理（ticket 递增）。`respond` 可按消息改结果（限流 / 失效 token / 结果不明）。
 */
export function createFakeExpo(
  respond: (message: ExpoMessage) => ExpoSendResult | undefined = () => undefined,
): ExpoPushGateway & {
  readonly sent: ExpoMessage[];
  readonly receiptsById: Map<string, ExpoReceipt>;
} {
  const sent: ExpoMessage[] = [];
  const receiptsById = new Map<string, ExpoReceipt>();
  let ticket = 0;
  return {
    sent,
    receiptsById,
    async send(message) {
      sent.push(message);
      const result = respond(message);
      if (result) return result;
      ticket += 1;
      return { kind: "accepted", ticket: `ticket-${ticket}` };
    },
    async receipts(ids) {
      return Object.fromEntries(
        ids.flatMap((id) => {
          const receipt = receiptsById.get(id);
          return receipt ? [[id, receipt] as const] : [];
        }),
      );
    },
  };
}

export interface FakeUser {
  readonly userId: string;
  readonly wallet?: string;
  readonly card?: PushUserCard;
  /** Bearer → 会话 id（null = 无登录设备的老会话）。 */
  readonly sessions?: Record<string, string | null>;
  /** 会话 id → 登录设备。 */
  readonly logins?: Record<string, InstallationLogin>;
}

/**
 * 假 users：会话 / 登录设备 / 资料都来自摆设。`revokedInstallations` 里的安装登录视为已失效（远程退出）。
 */
export function createFakeUsers(seed: readonly FakeUser[] = []): NotificationUsers & {
  readonly users: FakeUser[];
  readonly revokedInstallations: Set<string>;
} {
  const users = [...seed];
  const revokedInstallations = new Set<string>();
  const byId = (userId: string) => users.find((u) => u.userId === userId);
  return {
    users,
    revokedInstallations,
    async verifySession(bearer) {
      for (const user of users)
        if (user.sessions && bearer in user.sessions)
          return { userId: user.userId, sessionId: user.sessions[bearer] ?? null };
      return null;
    },
    sessionLogin: async (userId, sessionId) => byId(userId)?.logins?.[sessionId] ?? null,
    async loginCurrent(userId, installationId, deviceId, generation) {
      if (revokedInstallations.has(installationId)) return false;
      const login = Object.values(byId(userId)?.logins ?? {}).find(
        (l) => l.installation_id === installationId,
      );
      if (!login) return deviceId === null;
      return deviceId === null || (login.device_id === deviceId && generation === login.generation);
    },
    async sessionLoginDevices(userId, sessionIds) {
      const logins = byId(userId)?.logins ?? {};
      return [...new Set(sessionIds.flatMap((id) => (logins[id] ? [logins[id].device_id] : [])))];
    },
    walletOf: async (userId) => byId(userId)?.wallet ?? null,
    publicCard: async (userId) => byId(userId)?.card ?? null,
  };
}

/** 假收件箱 / 社交设置：按摆设回查，未摆的一律 null（= 不再该发）。 */
export function createFakeConversations(
  seed: Partial<ConversationPushSource> = {},
): ConversationPushSource {
  return {
    dmPushTarget: async () => null,
    groupPushTarget: async () => null,
    groupDigestPushTarget: async () => null,
    badgeCount: async () => 0,
    takeReadSync: async () => [],
    pushPreviewEnabled: async () => true,
    ...seed,
  };
}
/* eslint-enable @typescript-eslint/require-await -- 文件内替身到此结束 */
