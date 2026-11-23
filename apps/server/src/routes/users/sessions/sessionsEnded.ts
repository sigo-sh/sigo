import { sessionRevokeRpcContract } from "@sigla/bot/contract";
import { createRpcClient } from "@sigla/contract-kit";
import { currentTraceCarrier } from "@sigla/observability/cloudflare";

import type { Env } from "../../../bindings";
import { endSessionRequests } from "../sign-requests/signRequestRoutes";

/** 推 bot 关连接的等待上限：超时按「未确认」记日志，不拖住登出 / 撤销的响应。 */
const BOT_PUSH_DEADLINE_MS = 5_000;

const LOCAL_REASONS: ReadonlySet<string> = new Set([
  "BOT_SESSIONS_UNBOUND",
  "BOT_SESSIONS_TIMEOUT",
]);

/**
 * 会话结束后的唯一收口（登出 / 撤会话 / 撤设备 / 配对顶替，SIGLA-1906，ADR-0310）：作废这些会话挂着的待签，并推给 bot
 * 立即关掉它们的聊天连接。两件都尽力而为，失败只记日志、不让结束本身失败——待签在签名时还会再查一次，bot 连接在下一条消息
 * 进来时兜底复验。
 */
export async function sessionsEnded(
  env: Env,
  userId: string,
  sessionIds: readonly string[],
  now: number,
): Promise<void> {
  if (sessionIds.length === 0) return;
  await Promise.all([
    ...sessionIds.map((sessionId) => endSessionRequests(env, userId, sessionId, now)),
    closeBotSessions(env, userId, sessionIds),
  ]);
}

async function closeBotSessions(
  env: Env,
  userId: string,
  sessionIds: readonly string[],
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!env.BOT_SESSIONS) throw new Error("BOT_SESSIONS_UNBOUND");
    await Promise.race([
      createRpcClient(env.BOT_SESSIONS, sessionRevokeRpcContract, {
        trace: currentTraceCarrier,
      }).closeSessions({ userId, sessionIds: [...sessionIds] }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("BOT_SESSIONS_TIMEOUT")), BOT_PUSH_DEADLINE_MS);
      }),
    ]);
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "bot_session_close_unconfirmed",
        // 本文件自抛的固定码（未绑 / 超时）照记；RPC 抛的错只记错误类（ADR-0317 §5），消息可能带 bot 侧内部细节。
        reason:
          error instanceof Error && LOCAL_REASONS.has(error.message) ? error.message : "rpc_failed",
        errorClass: error instanceof Error ? error.name : typeof error,
      }),
    );
  } finally {
    clearTimeout(timer);
  }
}
