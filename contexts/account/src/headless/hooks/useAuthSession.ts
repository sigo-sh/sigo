/**
 * useAuthSession —— AuthSession 快照的薄订阅（平台中立 headless，ADR-0055）。
 *
 * 编排全在 React-free 的 AuthSession；本 hook 只做 useSyncExternalStore 绑定，
 * 不得在 React 层二次编排（见 CONTEXT.md「登录会话」Avoid）。
 */
import { useSyncExternalStore } from "react";

import type { AuthSession, AuthSessionSnapshot } from "../../application/AuthSession";

export function useAuthSession(session: AuthSession): AuthSessionSnapshot {
  return useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
}
