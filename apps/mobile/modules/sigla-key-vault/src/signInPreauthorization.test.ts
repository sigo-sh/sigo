// 建号即登录金库门面（SIG-232）：平台没有这组原生方法 ⇒ 门面不存在（壳降级）；有 ⇒ 地址小写过桥、原生错误收敛成
// `KeyVaultError`、签名形状不对宁可失败。
import { describe, expect, it, vi } from "vitest";

import { KeyVaultError } from "@sigla/wallet/shell";

import {
  createSignInPreauthorization,
  type NativeSignInPreauthorizationMethods,
} from "./signInPreauthorization";

const CHECKSUMMED = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const LOWER = CHECKSUMMED.toLowerCase();
const SIGNATURE = `0x${"ab".repeat(65)}`;

function nativeError(code: string, detail: string, message: string): Error {
  return Object.assign(new Error(`[${detail}] ${message}`), { code });
}

function fakeNative(overrides: Partial<NativeSignInPreauthorizationMethods> = {}) {
  return {
    deriveAccountWithSignIn: vi.fn(async () => ({ address: CHECKSUMMED, signInAuthorized: true })),
    confirmNewAccountSignIn: vi.fn(async () => undefined),
    signInWithPreauthorization: vi.fn(async () => SIGNATURE),
    discardLoginPreauthorization: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("createSignInPreauthorization", () => {
  it("平台原生缺任一方法 ⇒ 门面不存在（Android / 旧原生壳）", () => {
    expect(createSignInPreauthorization({})).toBeUndefined();
    const { discardLoginPreauthorization: _omit, ...partial } = fakeNative();
    expect(createSignInPreauthorization(partial)).toBeUndefined();
  });

  it("派生：回来的地址小写，带是否拿到预授权", async () => {
    const native = fakeNative();
    const vault = createSignInPreauthorization(native);
    await expect(vault?.deriveAccount(LOWER, 3)).resolves.toEqual({
      address: LOWER,
      signInAuthorized: true,
    });
    expect(native.deriveAccountWithSignIn).toHaveBeenCalledWith(LOWER, 3);
  });

  it("重复派生（不是新号）照实转达 signInAuthorized: false", async () => {
    const vault = createSignInPreauthorization(
      fakeNative({
        deriveAccountWithSignIn: vi.fn(async () => ({ address: LOWER, signInAuthorized: false })),
      }),
    );
    await expect(vault?.deriveAccount(LOWER, 0)).resolves.toMatchObject({
      signInAuthorized: false,
    });
  });

  it("新建 / 导入末步与登录签名：地址小写过桥", async () => {
    const native = fakeNative();
    const vault = createSignInPreauthorization(native);
    await vault?.confirmNewAccount(CHECKSUMMED);
    expect(native.confirmNewAccountSignIn).toHaveBeenCalledWith(LOWER);
    await expect(vault?.signIn(CHECKSUMMED, "siwe message", "challenge-id")).resolves.toBe(
      SIGNATURE,
    );
    expect(native.signInWithPreauthorization).toHaveBeenCalledWith(
      LOWER,
      "siwe message",
      "challenge-id",
    );
  });

  it("非法地址不过桥", async () => {
    const native = fakeNative();
    const vault = createSignInPreauthorization(native);
    await expect(vault?.signIn("0x1234", "m", "c")).rejects.toBeInstanceOf(KeyVaultError);
    await expect(vault?.confirmNewAccount("nope")).rejects.toBeInstanceOf(KeyVaultError);
    expect(native.signInWithPreauthorization).not.toHaveBeenCalled();
    expect(native.confirmNewAccountSignIn).not.toHaveBeenCalled();
  });

  it("原生拒绝收敛成 KeyVaultError（码 + detail）：取消 / 非新号 / 无预授权", async () => {
    const vault = createSignInPreauthorization(
      fakeNative({
        deriveAccountWithSignIn: vi.fn(async () => {
          throw nativeError("ERR_VAULT_USER_CANCELED", "UserCanceled", "user canceled");
        }),
        confirmNewAccountSignIn: vi.fn(async () => {
          throw nativeError(
            "ERR_VAULT_POLICY_REJECTED",
            "NotNewAccount",
            "not a newly added account",
          );
        }),
        signInWithPreauthorization: vi.fn(async () => {
          throw nativeError(
            "ERR_VAULT_POLICY_REJECTED",
            "NoLoginPreauthorization",
            "no login preauthorization",
          );
        }),
      }),
    );
    await expect(vault?.deriveAccount(LOWER, 1)).rejects.toMatchObject({
      code: "ERR_VAULT_USER_CANCELED",
    });
    await expect(vault?.confirmNewAccount(LOWER)).rejects.toMatchObject({
      code: "ERR_VAULT_POLICY_REJECTED",
      detail: "NotNewAccount",
    });
    await expect(vault?.signIn(LOWER, "m", "c")).rejects.toMatchObject({
      code: "ERR_VAULT_POLICY_REJECTED",
      detail: "NoLoginPreauthorization",
    });
  });

  it("签名形状不对 ⇒ 失败，不拿去兑换会话", async () => {
    const vault = createSignInPreauthorization(
      fakeNative({ signInWithPreauthorization: vi.fn(async () => "0xdead") }),
    );
    await expect(vault?.signIn(LOWER, "m", "c")).rejects.toThrow(/malformed signature/);
  });

  it("放弃预授权直通原生", async () => {
    const native = fakeNative();
    await createSignInPreauthorization(native)?.discard();
    expect(native.discardLoginPreauthorization).toHaveBeenCalledOnce();
  });
});
