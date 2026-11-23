import type { UserSessionController } from "@sigla/users";
import {
  isUnauthorizedUserApiError,
  sessionAccessFailureOf,
  UserSessionOperationError,
} from "@sigla/users/shell";

/**
 * 设备会话的 access token 现取（ADR-0249）：token 只在 users 会话 controller 内存，本机存储只有 refresh token。
 * 配对运行时的电脑侧请求（待签、设备列表、续期、退出、会话通道）都经这里拿凭据，不再读存储里的 Bearer。
 */
export type DeviceAccessSession = Pick<
  UserSessionController,
  "snapshot" | "subscribe" | "readAccessToken" | "refreshAfterRejection"
>;

export interface DeviceAccess {
  /**
   * 当场可用的 access token（过期则静默刷新）；没有会话 ⇒ null。
   * 刷新被服务端拒（会话已失效，controller 已清本机记录）⇒ 抛那个 401，调用方照「会话失效」收口。
   */
  readonly token: () => Promise<string | null>;
  /** 带 access 调一次；被拒（401）先刷新一次再重试一次，刷新也被拒才把 401 交回调用方。没有会话 ⇒ 抛 `missing`。 */
  readonly withAccess: <T>(run: (token: string) => Promise<T>) => Promise<T>;
}

export function createDeviceAccess(
  session: DeviceAccessSession,
  missing: () => Error = () => new UserSessionOperationError("not-authenticated"),
): DeviceAccess {
  /** 冷启动 / 刚扫码时 controller 还在用 refresh 恢复：等它落定再取，别把「恢复中」当成没登录。 */
  function settled(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (session.snapshot().status === "restoring") return false;
        resolve();
        return true;
      };
      if (check()) return;
      const unsubscribe = session.subscribe(() => {
        if (check()) unsubscribe();
      });
    });
  }

  async function token(): Promise<string | null> {
    await settled();
    try {
      return await session.readAccessToken();
    } catch (error) {
      const failure = sessionAccessFailureOf(error);
      if (failure === null || failure === "rejected") throw error;
      return null;
    }
  }

  async function current(): Promise<string> {
    const value = await token();
    if (value === null) throw missing();
    return value;
  }

  return {
    token,
    async withAccess(run) {
      const first = await current();
      try {
        return await run(first);
      } catch (error) {
        if (!isUnauthorizedUserApiError(error)) throw error;
        if (!(await session.refreshAfterRejection())) throw error;
        return run(await current());
      }
    },
  };
}
