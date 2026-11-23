import { describe, expect, it } from "vitest";

import {
  classifyUserSignedWriteFailure,
  dispatchUserSignedWrite,
  isAmbiguousUserSignedWrite,
  userSignedWriteDisposition,
  UserSignedWriteError,
} from "./userSignedWrite";

function named(name: string, extra: Record<string, unknown> = {}): Error {
  const error = new Error(name);
  error.name = name;
  return Object.assign(error, extra);
}

describe("classifyUserSignedWriteFailure", () => {
  it("超时 / socket 断 / 未知 ⇒ ambiguous", () => {
    expect(classifyUserSignedWriteFailure(named("TimeoutError"))).toBe("ambiguous");
    expect(classifyUserSignedWriteFailure(new TypeError("fetch failed"))).toBe("ambiguous");
    expect(classifyUserSignedWriteFailure("boom")).toBe("ambiguous");
    // 非 429 的原生 Response（5xx 可能发生在 HL 处理之后）仍是 ambiguous
    expect(
      classifyUserSignedWriteFailure(
        named("HttpRequestError", { response: new Response(null, { status: 502 }) }),
      ),
    ).toBe("ambiguous");
  });

  it("HL 结构化拒绝 / 429 ⇒ rejected", () => {
    expect(
      classifyUserSignedWriteFailure(
        named("ApiRequestError", { response: { status: "err", response: "Insufficient balance" } }),
      ),
    ).toBe("rejected");
    expect(
      classifyUserSignedWriteFailure(
        named("HttpRequestError", { response: new Response(null, { status: 429 }) }),
      ),
    ).toBe("rejected");
  });

  it("response 形状对不上不能当 rejected（fail closed）", () => {
    expect(classifyUserSignedWriteFailure(named("ProxyError", { response: { ok: false } }))).toBe(
      "ambiguous",
    );
  });

  it("用户拒签 / 切链失败 / 校验失败 ⇒ preDispatch", () => {
    expect(classifyUserSignedWriteFailure(named("UserRejectedRequestError"))).toBe("preDispatch");
    expect(classifyUserSignedWriteFailure(named("ChainSwitchError"))).toBe("preDispatch");
    expect(classifyUserSignedWriteFailure(named("ValidationError"))).toBe("preDispatch");
    expect(classifyUserSignedWriteFailure(named("SigningPolicyRejectedError"))).toBe("preDispatch");
    expect(classifyUserSignedWriteFailure(named("Wrapped", { cause: { code: 4001 } }))).toBe(
      "preDispatch",
    );
  });

  it("宿主补充判据只会升到 preDispatch", () => {
    const error = new Error("custom wallet failure");
    expect(classifyUserSignedWriteFailure(error)).toBe("ambiguous");
    expect(classifyUserSignedWriteFailure(error, { isPreDispatchFailure: () => true })).toBe(
      "preDispatch",
    );
  });
});

describe("dispatchUserSignedWrite", () => {
  it("成功原样返回", async () => {
    await expect(dispatchUserSignedWrite(async () => 7)).resolves.toBe(7);
  });

  it("失败标注 kind 并保留 cause，重复包装不改 kind", async () => {
    const cause = new TypeError("fetch failed");
    const error = await dispatchUserSignedWrite(async () => {
      throw cause;
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UserSignedWriteError);
    expect((error as UserSignedWriteError).kind).toBe("ambiguous");
    expect((error as UserSignedWriteError).cause).toBe(cause);

    const again = await dispatchUserSignedWrite(async () => {
      throw error;
    }).catch((e: unknown) => e);
    expect(again).toBe(error);
  });
});

describe("userSignedWriteDisposition", () => {
  it("只有 ambiguous 与未标注错误是 unknown", () => {
    expect(userSignedWriteDisposition(new UserSignedWriteError("ambiguous", "x"))).toBe("unknown");
    expect(userSignedWriteDisposition(new UserSignedWriteError("rejected", "x"))).toBe(
      "notSubmitted",
    );
    expect(userSignedWriteDisposition(new UserSignedWriteError("preDispatch", "x"))).toBe(
      "notSubmitted",
    );
    expect(userSignedWriteDisposition(new Error("?"))).toBe("unknown");
  });
});

describe("isAmbiguousUserSignedWrite", () => {
  it("只认已标注的 ambiguous", () => {
    expect(isAmbiguousUserSignedWrite(new UserSignedWriteError("ambiguous", "x"))).toBe(true);
    expect(isAmbiguousUserSignedWrite(new UserSignedWriteError("rejected", "x"))).toBe(false);
    expect(isAmbiguousUserSignedWrite(new RangeError("bad input"))).toBe(false);
  });
});
