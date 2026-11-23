import { describe, expect, it } from "vitest";

import { UserSignedWriteError } from "@sigla/shared-kernel";

import { WithdrawWriteError } from "../domain/withdraw/WithdrawError";
import { hyperliquidRejectionMessage } from "./hyperliquidRejection";

function hlRejection(message: string): Error {
  return Object.assign(new Error(message), {
    name: "ApiRequestError",
    response: { status: "err", response: message },
  });
}

describe("hyperliquidRejectionMessage", () => {
  it("HL 结构化拒绝包 → 返回 HL 原文", () => {
    expect(hyperliquidRejectionMessage(hlRejection("Insufficient balance for transfer"))).toBe(
      "Insufficient balance for transfer",
    );
  });

  it("传输层失败（原生 Response）不算 HL 答复", () => {
    const error = Object.assign(new Error("HTTP 502"), { response: new Response(null) });
    expect(hyperliquidRejectionMessage(error)).toBeNull();
  });

  it("签名 / 钱包侧失败不透传自由文本", () => {
    expect(hyperliquidRejectionMessage(new Error("Authorization: Bearer secret"))).toBeNull();
    expect(hyperliquidRejectionMessage({ code: 4001, message: "User rejected" })).toBeNull();
  });

  it("response 形状对不上（代理包装器挂的任意对象）→ null", () => {
    const error = Object.assign(new Error("wrapped"), { response: { ok: false } });
    expect(hyperliquidRejectionMessage(error)).toBeNull();
  });

  it("经 dispatchUserSignedWrite 包装后仍能取回 HL 原文（拆 cause）", () => {
    const wrapped = new UserSignedWriteError("rejected", "x", {
      cause: hlRejection("Insufficient balance"),
    });
    expect(hyperliquidRejectionMessage(wrapped)).toBe("Insufficient balance");
    expect(hyperliquidRejectionMessage(new UserSignedWriteError("ambiguous", "x"))).toBeNull();
  });

  it("经 WithdrawWriteError 包装后仍能取回 HL 原文（通用 cause 链）", () => {
    const wrapped = new WithdrawWriteError("rejected", "x", {
      cause: hlRejection("Insufficient balance for withdrawal"),
    });
    expect(hyperliquidRejectionMessage(wrapped)).toBe("Insufficient balance for withdrawal");
  });
});
