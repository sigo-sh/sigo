// 带所有者 token 调一次 apps/execution（同 bot / execution-target 的 `withOwnerSession`）：token 不进 queryKey，每次请求现读；
// 读不到或服务端回 401 ⇒ 只结束**发起这次请求时的那条**会话（旧 401 不动新会话）。
import type { OwnerSessionRef, TradeExecutionRuntime } from "./tradeExecutionRuntime";

export async function withOwnerSession<T>(
  runtime: TradeExecutionRuntime,
  session: OwnerSessionRef | null | undefined,
  options: {
    readonly run: (origin: string, accessToken: string) => Promise<T>;
    readonly error: (kind: "unavailable" | "session_invalid" | "superseded") => Error;
    readonly isSessionInvalid: (error: unknown) => boolean;
  },
): Promise<T> {
  const origin = runtime.executionOrigin();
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
