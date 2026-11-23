import { describe, expect, it } from "vitest";

import { projectPresentationError } from "./presentationError";

describe("projectPresentationError", () => {
  it("verbose 关闭时签名与资金错误只保留稳定摘要", () => {
    expect(
      projectPresentationError({
        summary: "Failed to enable trading",
        cause: new Error("Wallet RPC disconnected"),
        displayVerboseErrors: false,
      }),
    ).toEqual({ summary: "Failed to enable trading" });
    expect(
      projectPresentationError({
        summary: "Deposit failed",
        cause: new Error("Bridge transaction reverted"),
        displayVerboseErrors: false,
      }),
    ).toEqual({ summary: "Deposit failed" });
  });

  it("verbose 开启时保留摘要并投影底层 Error cause", () => {
    const cause = new Error("Wallet request failed", {
      cause: new Error("RPC endpoint unavailable"),
    });

    expect(
      projectPresentationError({
        summary: "Failed to enable trading",
        cause,
        displayVerboseErrors: true,
      }),
    ).toEqual({ summary: "Failed to enable trading", detail: "RPC endpoint unavailable" });
  });

  it("未知对象不被 stringify，仍返回非空稳定摘要", () => {
    const result = projectPresentationError({
      summary: "Withdrawal failed",
      cause: { response: { status: 500 } },
      displayVerboseErrors: true,
    });

    expect(result).toEqual({ summary: "Withdrawal failed" });
    expect(JSON.stringify(result)).not.toContain("response");
  });

  it("不从混合自由文本中摘取片段，避免遗漏同一消息里的敏感写请求详情", () => {
    const result = projectPresentationError({
      summary: "Deposit failed",
      cause: new Error(
        [
          "RPC rejected request",
          "Authorization: Bearer top-secret-token",
          "signature=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          'signedPayload={"action":"withdraw","token":"payload-token"}',
          'headers={"x-api-key":"header-secret"}',
          'requestBody={"privateKey":"wallet-secret","amount":"5"}',
        ].join("\n"),
      ),
      displayVerboseErrors: true,
    });

    expect(result).toEqual({ summary: "Deposit failed" });
  });

  it.each([
    "Authorization Basic c2VjcmV0",
    "privateKey sk-live-123",
    "signature deadbeef",
    "https://rpc.example?token=secret",
    '{"action":"withdraw","amount":"5"}',
    'x-api-key="header-secret"',
    "wallet user@example.com rejected the request",
    "wallet 0x1111111111111111111111111111111111111111 rejected the request",
    "word alpha beta gamma delta epsilon zeta eta theta iota kappa lambda",
    "action withdraw amount 5 destination alice",
  ])("不投影疑似敏感或完整请求内容：%s", (unsafeCause) => {
    expect(
      projectPresentationError({
        summary: "Deposit failed",
        cause: new Error(unsafeCause),
        displayVerboseErrors: true,
      }),
    ).toEqual({ summary: "Deposit failed" });
  });

  it("不投影超长自由文本，确保技术详情有固定长度上限", () => {
    const result = projectPresentationError({
      summary: "Deposit failed",
      cause: new Error("RPC unavailable retry later ".repeat(50)),
      displayVerboseErrors: true,
    });

    expect(result).toEqual({ summary: "Deposit failed" });
  });
});
