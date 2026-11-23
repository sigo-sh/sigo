import { UserRejectedRequestError } from "viem";
import { describe, expect, it } from "vitest";

import { ChainSwitchError } from "@sigla/account/testing";
import { UserSignedWriteError } from "@sigla/shared-kernel";

import { WithdrawWriteError } from "../domain/withdraw/WithdrawError";
import { classifyFundingError } from "./fundingError";

describe("classifyFundingError", () => {
  it("保留既有 chain-switch 失败语义", () => {
    const error = new ChainSwitchError(42161, {
      cause: { code: 4001, message: "User rejected the request" },
    });

    expect(classifyFundingError(error)).toBe("chainSwitchFailed");
  });

  it("识别 provider 直接抛出的 EIP-1193 用户拒绝", () => {
    const error = { code: 4001, message: "User rejected the request" };

    expect(classifyFundingError(error)).toBe("userRejected");
  });

  it("保留 shared withdraw 使用的 viem 用户拒绝语义", () => {
    const error = new UserRejectedRequestError(new Error("User rejected the request."));

    expect(classifyFundingError(error)).toBe("userRejected");
  });

  it("识别嵌套 RPC data 中的 base-fee 抬价", () => {
    const error = Object.assign(new Error("Internal JSON-RPC error."), {
      code: -32603,
      data: {
        message:
          "max fee per gas less than block base fee: address 0x7FEA6971Eb1663623690Edbb779a05DD9440d824, maxFeePerGas: 20000000 baseFee: 20042000",
      },
    });

    expect(classifyFundingError(error)).toBe("gasFeeChanged");
  });

  it("识别 fee-cap/base-fee 的同族 RPC 措辞", () => {
    expect(classifyFundingError(new Error("fee cap less than block base fee"))).toBe(
      "gasFeeChanged",
    );
  });

  it("识别支付 Arbitrum gas 的原生资产不足", () => {
    const error = new Error("transaction submission failed", {
      cause: new Error("insufficient funds for gas * price + value"),
    });

    expect(classifyFundingError(error)).toBe("insufficientGasFunds");
  });

  it("无法安全分类时保持 unknown，不把 USDC 余额问题误判成 gas 资产不足", () => {
    expect(classifyFundingError(new Error("insufficient USDC balance for transfer"))).toBe(
      "unknown",
    );
  });

  it("HL status:err 业务拒绝（经提现包装后在 cause 上）→ exchangeRejected", () => {
    const hlError = Object.assign(new Error("Insufficient balance for withdrawal"), {
      name: "ApiRequestError",
      response: { status: "err", response: "Insufficient balance for withdrawal" },
    });
    const wrapped = new WithdrawWriteError("rejected", hlError.message, { cause: hlError });

    expect(classifyFundingError(wrapped)).toBe("exchangeRejected");
  });

  it("HL 429（原生 Response）→ rateLimited，与业务拒绝区分", () => {
    const http = Object.assign(new Error("HTTP 429"), {
      name: "HttpRequestError",
      response: new Response(null, { status: 429 }),
    });
    const wrapped = new WithdrawWriteError("rejected", http.message, { cause: http });

    expect(classifyFundingError(wrapped)).toBe("rateLimited");
    expect(classifyFundingError(new UserSignedWriteError("rejected", "x", { cause: http }))).toBe(
      "rateLimited",
    );
  });

  it("非 429 的传输层失败不误判成 rateLimited", () => {
    const http = Object.assign(new Error("HTTP 502"), {
      response: new Response(null, { status: 502 }),
    });

    expect(classifyFundingError(http)).toBe("unknown");
  });

  it("钱包拒签优先于 HL 判据，不回归", () => {
    const error = Object.assign(new Error("User rejected"), { code: 4001 });

    expect(classifyFundingError(new WithdrawWriteError("preDispatch", "x", { cause: error }))).toBe(
      "userRejected",
    );
  });
});
