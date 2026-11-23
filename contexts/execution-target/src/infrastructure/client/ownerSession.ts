// 所有者会话调 apps/bot 的收口（与 bot 的 `withOwnerSession` 同语义；execution-target 不 import bot，这里自带一份）。
// token 不进 queryKey、不进 React state：每次请求现从壳的安全存储取（经 {@link ExecutionTargetRuntime}）；读不到（过期 / 被删）或服务端回 401
// ⇒ 只结束**发起这次请求时的那条会话**（旧 401 不动新会话），Bot tab 回到「使用当前钱包继续」（无 refresh，ADR-0189）。
import type { ExecutionTargetRuntime, OwnerSessionRef } from "./executionTargetRuntime";

/**
 * 带所有者 token 调一次 apps/bot。各端点模块只给自己的错误形状：
 * `error` 造「没配 origin / 没会话 / 意图已过期」三种失败，`isSessionInvalid` 认出服务端的 401。
 *
 * `superseded` = 发起这次调用的会话已不是当前会话（切身份 / 同钱包重新登录 / 已退出）：
 * 不发请求、不清新会话——旧闭包只作废自己。凭据边界的 scope 核对保证不会拿新 token 执行旧意图。
 */
export async function withOwnerSession<T>(
  runtime: ExecutionTargetRuntime,
  session: OwnerSessionRef | null | undefined,
  options: {
    readonly run: (origin: string, accessToken: string) => Promise<T>;
    readonly error: (kind: "unavailable" | "session_invalid" | "superseded") => Error;
    readonly isSessionInvalid: (error: unknown) => boolean;
  },
): Promise<T> {
  const origin = runtime.botOrigin();
  if (session == null) throw options.error("unavailable");
  const credential = await runtime.readOwnerCredential(session);
  if (credential.kind === "stale") throw options.error("superseded");
  if (credential.kind === "missing") {
    await runtime.settleRejectedSession(session);
    throw options.error("session_invalid");
  }
  try {
    return await options.run(origin, credential.accessToken);
  } catch (error) {
    if (options.isSessionInvalid(error)) await runtime.settleRejectedSession(session);
    throw error;
  }
}
