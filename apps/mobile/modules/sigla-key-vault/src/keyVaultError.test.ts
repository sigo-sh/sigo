import { describe, expect, it } from "vitest";

import { KeyVaultError } from "@sigla/wallet/testing";

import { toKeyVaultError } from "./keyVaultError";

// 原生抛出的 CodedError 形状：expo-modules-core 把 code 挂在 error.code，message 是原生侧的描述串。
function nativeError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

describe("toKeyVaultError", () => {
  it("把原生码表映射成带 code 的 KeyVaultError", () => {
    const error = toKeyVaultError(
      nativeError("ERR_VAULT_DEVICE_NOT_SECURE", "device passcode is not set"),
    );

    expect(error).toBeInstanceOf(KeyVaultError);
    expect(error.code).toBe("ERR_VAULT_DEVICE_NOT_SECURE");
    expect(error.detail).toBeUndefined();
    expect(error.message).toBe("device passcode is not set");
  });

  it("解析 [detail] 前缀：策略拒签原因", () => {
    const error = toKeyVaultError(
      nativeError("ERR_VAULT_POLICY_REJECTED", "[UnknownDomain] rejected by signing policy"),
    );

    expect(error.code).toBe("ERR_VAULT_POLICY_REJECTED");
    expect(error.detail).toBe("UnknownDomain");
    expect(error.message).toBe("rejected by signing policy");
  });

  it("解析带参数的 detail：助记词未知单词只给下标", () => {
    const error = toKeyVaultError(
      nativeError("ERR_VAULT_INVALID_MNEMONIC", "[UnknownWord:7] invalid mnemonic"),
    );

    expect(error.detail).toBe("UnknownWord:7");
  });

  it("expo 在 message 后追加的 cause 链不进 detail 也不进 message 首行之外", () => {
    const error = toKeyVaultError(
      nativeError(
        "ERR_VAULT_STORAGE",
        "[OSStatus:-25300] keychain read failed\n→ Caused by: something",
      ),
    );

    expect(error.detail).toBe("OSStatus:-25300");
    expect(error.message).toBe("keychain read failed");
  });

  it("Android：expo 把原生异常包成 FunctionCallException，detail 在 Caused by 那一行", () => {
    const error = toKeyVaultError(
      nativeError(
        "ERR_VAULT_POLICY_REJECTED",
        "Call to function 'SiglaKeyVault.signTypedData' has been rejected.\n→ Caused by: [UnknownDomain] rejected by signing policy",
      ),
    );

    expect(error.detail).toBe("UnknownDomain");
    expect(error.message).toBe("rejected by signing policy");
  });

  it("未知码（非金库错误）归 ERR_VAULT_UNKNOWN，原 message 保留", () => {
    const error = toKeyVaultError(nativeError("ERR_MODULE_NOT_FOUND", "Cannot find native module"));

    expect(error.code).toBe("ERR_VAULT_UNKNOWN");
    expect(error.message).toBe("Cannot find native module");
  });

  it("非 Error 抛出物也能收敛", () => {
    expect(toKeyVaultError("boom").code).toBe("ERR_VAULT_UNKNOWN");
  });

  it("已是 KeyVaultError 原样返回", () => {
    const original = new KeyVaultError("ERR_VAULT_USER_CANCELED", "user canceled authentication");

    expect(toKeyVaultError(original)).toBe(original);
  });
});
