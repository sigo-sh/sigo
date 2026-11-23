import { UserRejectedRequestError } from "viem";
import { describe, expect, it } from "vitest";

import { KeyVaultError } from "@sigla/wallet/testing";

import {
  ChainSwitchError,
  classifyWalletError,
  isDeviceWithoutPasscode,
  isVaultAuthenticationFailed,
} from "./walletError";

describe("classifyWalletError", () => {
  it.each([
    ["userRejected", new UserRejectedRequestError(new Error("User rejected the request."))],
    ["chainSwitchFailed", new ChainSwitchError(421_614)],
    ["needsDeposit", new Error("Must deposit before performing actions")],
    [
      "builderApprovalLimit",
      new Error(
        "Too many builders approved. Remove a builder by calling approve with max fee of 0.",
      ),
    ],
    ["extraAgentAlreadyUsed", new Error("Extra agent already used.")],
    // SIGLA-1700 mainnet 实测原文（docs/spikes/hl-named-agent-mainnet-cap/FINDINGS.md）
    [
      "agentLimitReached",
      new Error("Too many extra agents for cumulative volume traded. Current limit is 3"),
    ],
    ["nonceConflict", new Error("Nonce must be greater than 1740000000000")],
    ["agentInvalid", new Error("Agent is invalid or expired")],
    ["contractWalletUnsupported", new Error("Contract wallet is not supported")],
    ["unknown", new Error("socket closed")],
  ] as const)("把真实错误形状归入 %s", (expected, error) => {
    expect(classifyWalletError(error)).toBe(expected);
  });

  it("密钥金库认证面被取消（含包在 cause 链里）⇒ userRejected；其余金库错误不算", () => {
    const canceled = new KeyVaultError("ERR_VAULT_USER_CANCELED", "user canceled authentication");
    expect(classifyWalletError(canceled)).toBe("userRejected");
    expect(classifyWalletError(new Error("sign failed", { cause: canceled }))).toBe("userRejected");
    expect(classifyWalletError(new KeyVaultError("ERR_VAULT_AUTH_FAILED", "locked out"))).toBe(
      "unknown",
    );
  });

  it("金库认证没过（认错脸 / 锁定，含 cause 链）⇒ 认证失败；取消与其它金库错误不算", () => {
    const failed = new KeyVaultError(
      "ERR_VAULT_AUTH_FAILED",
      "authentication failed",
      "LAError:-1",
    );
    expect(isVaultAuthenticationFailed(failed)).toBe(true);
    expect(isVaultAuthenticationFailed(new Error("sign failed", { cause: failed }))).toBe(true);
    expect(
      isVaultAuthenticationFailed(new KeyVaultError("ERR_VAULT_USER_CANCELED", "canceled")),
    ).toBe(false);
    expect(isVaultAuthenticationFailed(new KeyVaultError("ERR_VAULT_INTERNAL", "boom"))).toBe(
      false,
    );
    expect(isVaultAuthenticationFailed(new Error("socket closed"))).toBe(false);
  });

  it("沿 SDK 包装的 cause 链识别切链失败", () => {
    const wrapped = new Error("Failed to sign typed data", {
      cause: new ChainSwitchError(421_614, {
        cause: new UserRejectedRequestError(new Error("User rejected")),
      }),
    });

    expect(classifyWalletError(wrapped)).toBe("chainSwitchFailed");
  });
});

describe("isDeviceWithoutPasscode", () => {
  it("金库「设备无锁屏」失败码（含被签名错误包在 cause 链里）⇒ true；其它金库错误 / 普通错误 ⇒ false", () => {
    const noPasscode = new KeyVaultError(
      "ERR_VAULT_DEVICE_NOT_SECURE",
      "device passcode is not set",
    );
    expect(isDeviceWithoutPasscode(noPasscode)).toBe(true);
    expect(isDeviceWithoutPasscode(new Error("wrapped", { cause: noPasscode }))).toBe(true);
    expect(
      isDeviceWithoutPasscode(new KeyVaultError("ERR_VAULT_USER_CANCELED", "user canceled")),
    ).toBe(false);
    expect(isDeviceWithoutPasscode(new Error("device passcode is not set"))).toBe(false);
  });
});
