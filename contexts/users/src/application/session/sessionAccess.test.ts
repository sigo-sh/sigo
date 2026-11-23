// 会话外请求方（Bot / 策略 / 推送 / 待签 / 设备会话）向 controller 取 access、收口 401 的共用判据。
import { describe, expect, it, vi } from "vitest";

import { UserApiError } from "../../domain/userApiError";
import { UserSessionOperationError } from "../../domain/userSessionError";
import { sessionAccessFailureOf, settleRejectedSession } from "./sessionAccess";

describe("sessionAccessFailureOf：取 access 失败的分档", () => {
  it.each([
    ["身份已换（superseded）", new UserSessionOperationError("superseded"), "stale"],
    ["服务端拒了会话（401）", new UserApiError("unauthorized", { status: 401 }), "rejected"],
    [
      "刷新判被盗",
      new UserApiError("unauthorized", { status: 401, serverCode: "SESSION_COMPROMISED" }),
      "rejected",
    ],
    ["没有会话", new UserSessionOperationError("not-authenticated"), "missing"],
    ["身份错配", new UserSessionOperationError("identity-mismatch"), "missing"],
    ["离线", new UserApiError("network"), null],
    ["5xx", new UserApiError("server", { status: 503 }), null],
    ["未知异常", new Error("boom"), null],
  ])("%s", (_name, error, expected) => {
    expect(sessionAccessFailureOf(error)).toBe(expected);
  });
});

describe("settleRejectedSession：被拒后刷新一次", () => {
  const sessionWith = (refreshAfterRejection: () => Promise<boolean>) => ({
    refreshAfterRejection: vi.fn(refreshAfterRejection),
  });

  it("换出新 access ⇒ stale；刷新也被拒（会话已清）⇒ cleared；都只刷新一次", async () => {
    const refreshed = sessionWith(() => Promise.resolve(true));
    await expect(settleRejectedSession(refreshed)).resolves.toBe("stale");
    expect(refreshed.refreshAfterRejection).toHaveBeenCalledOnce();

    const cleared = sessionWith(() => Promise.resolve(false));
    await expect(settleRejectedSession(cleared)).resolves.toBe("cleared");
    expect(cleared.refreshAfterRejection).toHaveBeenCalledOnce();
  });

  it.each([
    ["离线", new UserApiError("network")],
    ["服务端 5xx", new UserApiError("server", { status: 502 })],
    ["服务不可用", new UserApiError("unavailable", { status: 503 })],
    ["限流 429", new UserApiError("rate-limited", { status: 429 })],
    ["刷新途中换了身份", new UserSessionOperationError("superseded")],
  ])("预期内的临时失败（%s）⇒ stale，不清会话、不再重试", async (_name, error) => {
    const session = sessionWith(() => Promise.reject(error));
    await expect(settleRejectedSession(session)).resolves.toBe("stale");
    expect(session.refreshAfterRejection).toHaveBeenCalledOnce();
  });

  it.each([
    ["存储写失败", new UserSessionOperationError("storage")],
    ["响应畸形", new UserApiError("malformed")],
    ["程序错误", new TypeError("x is not a function")],
  ])("意料之外的失败（%s）原样抛出，不吞成 stale", async (_name, error) => {
    await expect(settleRejectedSession(sessionWith(() => Promise.reject(error)))).rejects.toBe(
      error,
    );
  });
});
