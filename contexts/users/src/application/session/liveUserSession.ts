import type { UserSessionRecord } from "../../domain/userSession";
import type { IssuedUserSession, UserAccessToken } from "./userSession";

/**
 * controller 内存里的一条活会话（ADR-0249）：持久记录（refresh token + 元数据）+ 只在内存的 access token。
 *
 * 对象本身是这条会话的**身份句柄**——轮换只替换它的字段，不换对象，所以在途请求按引用核对「仍是同一条会话」
 * 时不会被一次刷新误判为已换会话。
 */
export interface LiveUserSession {
  record: UserSessionRecord;
  access: UserAccessToken | null;
  /** 在途刷新：同一条会话同一时刻只有一个，并发的请求等同一个结果。 */
  refreshing: Promise<string> | null;
}

/** access token 剩余寿命不足这么多就先刷新再用：抵消端上与服务端的时钟偏差和请求在途时间。 */
export const ACCESS_TOKEN_REFRESH_LEEWAY_MS = 60_000;

export function liveSessionOf(issued: IssuedUserSession): LiveUserSession {
  return { record: issued.record, access: issued.access, refreshing: null };
}

/** 从存储恢复的记录：access 先留空，由调用方刷新补上。 */
export function restoredLiveSession(record: UserSessionRecord): LiveUserSession {
  return { record, access: null, refreshing: null };
}

/** 还能直接用的 access token；过期 / 快过期 / 没有 ⇒ null。 */
export function usableAccessToken(live: LiveUserSession, nowMs: number): string | null {
  const access = live.access;
  if (access === null || !(access.expiresAtMs - ACCESS_TOKEN_REFRESH_LEEWAY_MS > nowMs))
    return null;
  return access.token;
}

/** 单飞：已有在途刷新就等它，否则发起 `rotate` 并登记，结束后清掉登记。 */
export function refreshOnce(live: LiveUserSession, rotate: () => Promise<string>): Promise<string> {
  if (live.refreshing !== null) return live.refreshing;
  const pending = rotate();
  live.refreshing = pending;
  const settle = () => {
    if (live.refreshing === pending) live.refreshing = null;
  };
  pending.then(settle, settle);
  return pending;
}
