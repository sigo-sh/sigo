import type {
  ClearedUserSessionIdentity,
  UserApiProvider,
  UserSessionRecord,
  UserSessionStore,
} from "@sigla/users";
import {
  createUserSessionController,
  normalizeUserWalletAddress,
  UserSessionOperationError,
} from "@sigla/users/shell";

import type {
  DeviceSessionRecord,
  DeviceSessionStore,
} from "../auth/paired-phone/deviceSessionStore";

/**
 * 把扫码设备会话存储接到 users controller（ADR-0249）：存储只交 refresh token 与元数据，access token 只在 controller
 * 内存；controller 恢复时刷新、过期前静默轮换，新 refresh token 经 `write` 写回同一条设备会话。不签名、不另行登录。
 */
export function createPairedUserSession(deps: {
  readonly devices: DeviceSessionStore;
  readonly api: UserApiProvider;
  readonly origin: () => string;
  readonly now: () => number;
  /** 跨标签页的刷新互斥（`navigator.locks`）：同一浏览器的标签共用一份设备会话，轮换必须串行（ADR-0249 §4）。 */
  readonly refreshLock?: <T>(key: string, task: () => Promise<T>) => Promise<T>;
  readonly onSessionCleared: (identity: ClearedUserSessionIdentity) => void;
}) {
  const originOf = (record: DeviceSessionRecord) => record.apiOrigin || deps.origin();
  const matches = (record: DeviceSessionRecord | null, origin: string, wallet: string) =>
    record !== null &&
    originOf(record) === origin &&
    normalizeUserWalletAddress(record.walletAddress) === wallet;

  const store: UserSessionStore = {
    async read(target) {
      // 每次都重读 IndexedDB：别的标签页可能刚轮换过 refresh，内存里那枚已被换掉。
      const record = await deps.devices.reload();
      if (!matches(record, target.apiOrigin, target.walletAddress) || record === null) return null;
      return {
        ...target,
        userId: record.userId,
        refreshToken: record.refreshToken,
        sessionExpiresAt: new Date(record.expiresAt).toISOString(),
      };
    },
    async write(target, session) {
      // 只写回轮换结果：新会话只能由扫码兑换落盘，users 不另行登录。会话到期以服务端为准（续期后会延长）。
      const record = deps.devices.current();
      if (
        !matches(record, target.apiOrigin, target.walletAddress) ||
        record?.userId !== session.userId
      )
        throw new UserSessionOperationError("superseded");
      await deps.devices.update({
        refreshToken: session.refreshToken,
        expiresAt: Date.parse(session.sessionExpiresAt),
      });
    },
    async removeIfTokenMatches(target, token) {
      const record = deps.devices.current();
      if (
        !matches(record, target.apiOrigin, target.walletAddress) ||
        record?.refreshToken !== token
      )
        return false;
      await deps.devices.clear();
      return true;
    },
    async removeAllForWallet(walletAddress): Promise<readonly UserSessionRecord[]> {
      const record = deps.devices.current();
      if (record && normalizeUserWalletAddress(record.walletAddress) === walletAddress)
        await deps.devices.clear();
      return [];
    },
  };
  const session = createUserSessionController({
    store,
    signer: null,
    resolveApiOrigin: deps.origin,
    now: deps.now,
    ...(deps.refreshLock === undefined ? {} : { refreshLock: deps.refreshLock }),
    apiForOrigin: (origin) => deps.api.forOrigin(origin),
    onSessionCleared: deps.onSessionCleared,
  });

  function start() {
    // 按会话（sessionId）判变化：refresh 轮换写回 / 续期只改同一条会话的字段，不该触发重新恢复（那会再刷新一轮）。
    let previous: string | null | undefined;
    const sync = () => {
      const state = deps.devices.getState();
      if (state.status === "loading") return;
      const record = state.record;
      const sessionId = record?.sessionId ?? null;
      if (sessionId === previous) return;
      const snapshot = session.snapshot();
      previous = sessionId;
      if (record === null) {
        if (
          snapshot.signedOutReason !== "invalid" &&
          snapshot.signedOutReason !== "expired" &&
          snapshot.signedOutReason !== "compromised"
        )
          session.bindWallet(null);
        if (snapshot.apiOrigin && snapshot.walletAddress && snapshot.userId)
          deps.onSessionCleared({
            apiOrigin: snapshot.apiOrigin,
            walletAddress: snapshot.walletAddress,
            userId: snapshot.userId,
          });
        return;
      }
      const wallet = normalizeUserWalletAddress(record.walletAddress);
      if (snapshot.walletAddress === wallet) void session.retrySession();
      else session.bindWallet(wallet);
    };
    // 离线打开不卡在 session-error：恢复时刷新失败按本机记录进入 ready，第一个联网请求时再刷新（ADR-0249 §4）。
    const unsubscribe = deps.devices.subscribe(sync);
    sync();
    void deps.devices.load();
    return unsubscribe;
  }
  return { session, start };
}
