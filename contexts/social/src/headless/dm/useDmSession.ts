// 私信 hook 要的「当前登录用户」：users 会话就绪且有 user_id 才给，否则 null（入口隐藏、不连 WS）。
// `apiOrigin` 给「我是否关注对方」（陌生人安全条，SIGLA-2146）这类个性化关系查询用。
import { useUserSession } from "@sigla/users";

export function useDmSession(): {
  readonly userId: string;
  readonly apiOrigin: string | null;
} | null {
  const snapshot = useUserSession();
  return snapshot.sessionPresent && snapshot.status === "ready" && snapshot.userId !== null
    ? { userId: snapshot.userId, apiOrigin: snapshot.apiOrigin }
    : null;
}
