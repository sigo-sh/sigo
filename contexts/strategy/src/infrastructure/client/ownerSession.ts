// strategy 所有者会话的唯一读取口（SIGLA-1978，做法同 Bot 的 `withOwnerSession`）。token 不进 queryKey、不进 React state：每次请求
// 现从壳的安全存储取（经 {@link StrategyRuntime}）；读不到（过期 / 被删）或服务端回 401 ⇒ 只结束**发起这次请求时的那条会话**
// （旧 401 不动新会话）。
import {
  isSessionInvalid,
  SESSION_INVALID,
  StrategyApiError,
  SUPERSEDED,
  UNAVAILABLE,
} from "./strategyApiError";
import type { StrategyOwnerSession, StrategyRuntime } from "./strategyRuntime";

/**
 * 带所有者 token 调一次 apps/strategy。`superseded` = 发起这次调用的会话已不是当前会话：不发请求、不清新会话——旧闭包只作废
 * 自己。凭据边界的 scope 核对保证不会拿新 token 执行旧意图。
 */
export async function withOwnerSession<T>(
  runtime: StrategyRuntime,
  session: StrategyOwnerSession | null | undefined,
  run: (origin: string, accessToken: string) => Promise<T>,
): Promise<T> {
  const origin = runtime.strategyOrigin();
  if (session == null) throw new StrategyApiError({ code: UNAVAILABLE });
  const credential = await runtime.readOwnerCredential(session);
  if (credential.kind === "stale") throw new StrategyApiError({ code: SUPERSEDED });
  if (credential.kind === "missing") {
    await runtime.settleRejectedSession(session);
    throw new StrategyApiError({ code: SESSION_INVALID });
  }
  try {
    return await run(origin, credential.accessToken);
  } catch (error) {
    if (isSessionInvalid(error)) await runtime.settleRejectedSession(session);
    throw error;
  }
}
