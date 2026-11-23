import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Network } from "@sigla/shared-kernel";
import { KeyVaultError } from "@sigla/wallet/testing";

import { createRestrictedUserLoginSigner } from "./userLoginSigner";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../user-session/nativeLoginSigner", () => ({
  nativeLoginSupported: true,
  signLoginWithVault: vi.fn(),
}));

const { signLoginWithVault } = await import("../user-session/nativeLoginSigner");
const signLogin = vi.mocked(signLoginWithVault);

const MASTER = "0x68ca000000000000000000000000000000000e03";
const MESSAGE = "api.testnet.sigla.pro wants you to sign in with your Ethereum account:\n…";
const CHALLENGE = "6b0c6b1e-0000-4000-8000-000000000001";
const SIGNATURE = `0x${"ab".repeat(65)}`;

function signerOf(
  overrides: { platform?: string; network?: Network; activeWallet?: string | undefined } = {},
) {
  return createRestrictedUserLoginSigner({
    platform: overrides.platform ?? "ios",
    network: () => overrides.network ?? "testnet",
    activeWallet: () => ("activeWallet" in overrides ? overrides.activeWallet : MASTER),
    signLogin,
  });
}

beforeEach(() => {
  signLogin.mockReset().mockResolvedValue(SIGNATURE as `0x${string}`);
});

describe("受限原生登录签名适配器（SIGLA-1631 接线）", () => {
  it("master / 完整消息 / 挑战 ID 原样交给受限原生入口，返回 65B 签名", async () => {
    const signature = await signerOf().signLoginMessage({
      walletAddress: MASTER,
      challengeId: CHALLENGE,
      message: MESSAGE,
    });

    expect(signature).toBe(SIGNATURE);
    expect(signLogin).toHaveBeenCalledExactlyOnceWith(MASTER, MESSAGE, CHALLENGE);
  });

  it("服务端显式 requestId 与挑战不一致 ⇒ 拒签（签的必须是将要兑换的那一份）", async () => {
    await expect(
      signerOf().signLoginMessage({
        walletAddress: MASTER,
        challengeId: CHALLENGE,
        requestId: "another-challenge",
        message: MESSAGE,
      }),
    ).rejects.toThrow(/request id/);
    expect(signLogin).not.toHaveBeenCalled();
  });

  it("Android 与 iOS 同样开放（SIGLA-1702）", async () => {
    const signer = signerOf({ platform: "android" });
    await expect(
      signer.signLoginMessage({ walletAddress: MASTER, challengeId: CHALLENGE, message: MESSAGE }),
    ).resolves.toMatch(/^0x[0-9a-f]{130}$/i);
  });

  it("非 iOS / Android 平台 / mainnet 关闭：不调原生", async () => {
    await expect(
      signerOf({ platform: "web" }).signLoginMessage({
        walletAddress: MASTER,
        challengeId: CHALLENGE,
        message: MESSAGE,
      }),
    ).rejects.toThrow(/iOS and Android/);
    await expect(
      signerOf({ network: "mainnet" }).signLoginMessage({
        walletAddress: MASTER,
        challengeId: CHALLENGE,
        message: MESSAGE,
      }),
    ).rejects.toThrow(/testnet/);
    expect(signLogin).not.toHaveBeenCalled();
  });

  it("不是钱包地址 / 已不是活跃账户 ⇒ 拒签（不拿别的地址去签）", async () => {
    await expect(
      signerOf().signLoginMessage({
        walletAddress: "0xnot-an-address",
        challengeId: CHALLENGE,
        message: MESSAGE,
      }),
    ).rejects.toThrow(/wallet address/);
    await expect(
      signerOf({ activeWallet: "0x2222222222222222222222222222222222222222" }).signLoginMessage({
        walletAddress: MASTER,
        challengeId: CHALLENGE,
        message: MESSAGE,
      }),
    ).rejects.toThrow(/active wallet/);
    await expect(
      signerOf({ activeWallet: undefined }).signLoginMessage({
        walletAddress: MASTER,
        challengeId: CHALLENGE,
        message: MESSAGE,
      }),
    ).rejects.toThrow(/active wallet/);
    expect(signLogin).not.toHaveBeenCalled();
  });

  it("原生返回的不是 65B 十六进制签名 ⇒ 拒", async () => {
    signLogin.mockResolvedValue("0xdead" as `0x${string}`);
    await expect(
      signerOf().signLoginMessage({
        walletAddress: MASTER,
        challengeId: CHALLENGE,
        message: MESSAGE,
      }),
    ).rejects.toThrow(/non-signature/);
  });

  it("只有原生「用户取消」算取消；其他拒签 / 故障仍按真实失败", () => {
    const signer = signerOf();
    expect(signer.isCancellation?.(new KeyVaultError("ERR_VAULT_USER_CANCELED", "canceled"))).toBe(
      true,
    );
    expect(signer.isCancellation?.(new KeyVaultError("ERR_VAULT_AUTH_FAILED", "locked"))).toBe(
      false,
    );
    expect(signer.isCancellation?.(new Error("canceled"))).toBe(false);
  });
});
