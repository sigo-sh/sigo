import { UserApiError } from "@sigla/users/shell";

/**
 * 关注 / 取关写入失败的提示分档（SIGLA-2092）。
 * - `unavailable`：服务端以 `FOLLOW_UNAVAILABLE` 拒绝（屏蔽关系，含被对方屏蔽这种客户端读不到的方向）；
 * - `unconfirmed`：其余失败（含超时），写入可能已被服务端接受，只能让用户刷新确认。
 */
export type FollowProblem = "unavailable" | "unconfirmed";

export function followProblemOf(error: unknown): FollowProblem | null {
  if (error === null || error === undefined) return null;
  return error instanceof UserApiError && error.serverCode === "FOLLOW_UNAVAILABLE"
    ? "unavailable"
    : "unconfirmed";
}
