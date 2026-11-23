import { describe, expect, it, vi } from "vitest";

import { withOwnerSession } from "./ownerSession";
import { SESSION_INVALID, StrategyApiError, SUPERSEDED, UNAVAILABLE } from "./strategyApiError";
import type { OwnerCredentialRead, StrategyOwnerSession, StrategyRuntime } from "./strategyRuntime";

// 所有者会话读取口（SIGLA-1978，同 Bot 的 `withOwnerSession`）：没会话不发请求；会话已换（stale）不发请求、不清新会话；
// 本机没有有效 token 或服务端回 401 ⇒ 只结束发起这次请求的那条会话。

const SESSION = { userId: "u1", walletAddress: "0xabc", revision: 1 } as StrategyOwnerSession;

function runtimeWith(credential: OwnerCredentialRead) {
  const settle = vi.fn(() => Promise.resolve("cleared" as const));
  const runtime: StrategyRuntime = {
    strategyOrigin: () => "https://strategy.test",
    readOwnerCredential: () => Promise.resolve(credential),
    settleRejectedSession: settle,
  };
  return { runtime, settle };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof StrategyApiError)) throw new Error("expected StrategyApiError");
  return error.code;
}

describe("withOwnerSession", () => {
  it("拿到 token：带 origin 与 token 调用", async () => {
    const { runtime, settle } = runtimeWith({ kind: "ok", accessToken: "t" });
    const run = vi.fn(() => Promise.resolve("done"));
    await expect(withOwnerSession(runtime, SESSION, run)).resolves.toBe("done");
    expect(run).toHaveBeenCalledWith("https://strategy.test", "t");
    expect(settle).not.toHaveBeenCalled();
  });

  it("没有会话：UNAVAILABLE，不读 token、不发请求", async () => {
    const { runtime } = runtimeWith({ kind: "ok", accessToken: "t" });
    const run = vi.fn();
    expect(await codeOf(withOwnerSession(runtime, null, run))).toBe(UNAVAILABLE);
    expect(run).not.toHaveBeenCalled();
  });

  it("会话已换（stale）：SUPERSEDED，不发请求，也不动新会话", async () => {
    const { runtime, settle } = runtimeWith({ kind: "stale" });
    const run = vi.fn();
    expect(await codeOf(withOwnerSession(runtime, SESSION, run))).toBe(SUPERSEDED);
    expect(run).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it("本机没有有效 token：结束这条会话，SESSION_INVALID", async () => {
    const { runtime, settle } = runtimeWith({ kind: "missing" });
    expect(await codeOf(withOwnerSession(runtime, SESSION, vi.fn()))).toBe(SESSION_INVALID);
    expect(settle).toHaveBeenCalledWith(SESSION);
  });

  it("服务端回 401：结束这条会话、错误照抛；别的错误不动会话", async () => {
    const { runtime, settle } = runtimeWith({ kind: "ok", accessToken: "t" });
    const rejected = () =>
      Promise.reject(new StrategyApiError({ code: SESSION_INVALID, status: 401 }));
    expect(await codeOf(withOwnerSession(runtime, SESSION, rejected))).toBe(SESSION_INVALID);
    expect(settle).toHaveBeenCalledTimes(1);

    const quota = () =>
      Promise.reject(new StrategyApiError({ code: "BACKTEST_QUOTA_EXCEEDED", status: 429 }));
    expect(await codeOf(withOwnerSession(runtime, SESSION, quota))).toBe("BACKTEST_QUOTA_EXCEEDED");
    expect(settle).toHaveBeenCalledTimes(1);
  });
});
