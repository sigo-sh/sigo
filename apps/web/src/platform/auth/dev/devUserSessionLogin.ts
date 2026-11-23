/**
 * DEV_AUTO_AUTH 的 users 会话（SIGLA-1840）：dev master 私钥对本地 `apps/server` 走既有 SIWE
 * （`POST /auth/challenges` → personal_sign → `POST /auth/session`），把 refresh token 落进扫码登录同一份设备会话存储，
 * users controller 照常恢复、过期前静默轮换（ADR-0249），页面开再久也不掉回登录弹窗。只在 `import.meta.env.DEV`
 * 分支装配（见 `deviceSessions`）。
 *
 * 做成持久化包装而不是登录后另写：存储首读在登录结束前一直停在 `loading`，Bot 页不会先闪登录框。
 * 登出语义沿用既有：`clear` 照常删除，本次页面不再自动登录；刷新页面重新建立。
 */
import type { Network } from "@sigla/shared-kernel";
import type { UserApi } from "@sigla/users";

import type {
  DeviceSessionPersistence,
  DeviceSessionRecord,
} from "../paired-phone/deviceSessionStore";

export interface DevUserLoginResult {
  /** 设备会话槽位 id：SIWE 响应不带 server 的 session_id，用 challengeId 充当（DEV 下只作本地标识）。 */
  readonly sessionId: string;
  readonly refreshToken: string;
  readonly userId: string;
  readonly walletAddress: string;
  readonly expiresAt: number;
}

export type DevUserLogin = (walletAddress: string) => Promise<DevUserLoginResult>;

/** 剩余有效期进了扫码会话的续期窗口（7 天）会弹「在手机上续期」，DEV 会话提前换新。 */
const RELOGIN_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;

/** SIWE 三步；签名只经调用方注入的 `signMessage`，私钥不过本模块。 */
export function createDevSiweLogin(deps: {
  readonly api: () => Pick<UserApi, "createLoginChallenge" | "createSession">;
  readonly signMessage: (message: string) => Promise<`0x${string}`>;
}): DevUserLogin {
  return async (walletAddress) => {
    const api = deps.api();
    const challenge = await api.createLoginChallenge(walletAddress);
    const session = await api.createSession(
      challenge.challengeId,
      await deps.signMessage(challenge.message),
    );
    // 只留 refresh token：access 由 users controller 恢复时刷新换出，只在内存。
    return {
      sessionId: challenge.challengeId,
      refreshToken: session.refreshToken,
      userId: session.user.userId,
      walletAddress: session.user.walletAddress,
      expiresAt: Date.parse(session.sessionExpiresAt),
    };
  };
}

function isReusableSession(
  value: unknown,
  deps: { readonly walletAddress: string; readonly apiOrigin: string; readonly now: () => number },
): boolean {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<DeviceSessionRecord>;
  return (
    record.version === 2 &&
    typeof record.refreshToken === "string" &&
    typeof record.walletAddress === "string" &&
    record.walletAddress.toLowerCase() === deps.walletAddress.toLowerCase() &&
    record.apiOrigin === deps.apiOrigin &&
    typeof record.expiresAt === "number" &&
    record.expiresAt - deps.now() > RELOGIN_BEFORE_MS
  );
}

export function withDevUserSessionLogin(
  inner: DeviceSessionPersistence,
  deps: {
    readonly walletAddress: string;
    readonly login: DevUserLogin;
    readonly network: () => Network;
    readonly apiOrigin: string;
    readonly now: () => number;
  },
): DeviceSessionPersistence {
  return {
    async read(key) {
      const stored = await inner.read(key);
      if (isReusableSession(stored, deps)) return stored;
      try {
        const session = await deps.login(deps.walletAddress);
        const record: DeviceSessionRecord = {
          version: 2,
          apiOrigin: deps.apiOrigin,
          network: deps.network(),
          sessionId: session.sessionId,
          refreshToken: session.refreshToken,
          userId: session.userId,
          client: "web",
          walletAddress: session.walletAddress,
          // 没有配对的设备 agent：DEV 交易走 DevAutoAuth 自己的 agent。
          agentName: "",
          agentAddress: "",
          expiresAt: session.expiresAt,
        };
        await inner.write(key, record);
        return record;
      } catch (error) {
        // 本地 server 没起 / 拒签：不阻塞页面，退回现有登录弹窗。
        console.warn(
          "[dev-wallet] users session login failed; falling back to login dialog.",
          error,
        );
        return stored;
      }
    },
    write: (key, value) => inner.write(key, value),
    remove: (key) => inner.remove(key),
  };
}
