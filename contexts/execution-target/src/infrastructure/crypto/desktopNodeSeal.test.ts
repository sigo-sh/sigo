import { describe, expect, it } from "vitest";

import { toBase64Url } from "@sigla/shared-kernel/server";

import {
  deriveDesktopNodeKey,
  desktopNodeKeyFingerprint,
  isDesktopNodePublicKey,
  openDesktopNodeToken,
  sealDesktopNodeToken,
  verifyDesktopNodeSignature,
} from "./desktopNodeSeal";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RAW = "r".repeat(43);
const NODE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MESSAGE = new TextEncoder().encode("ticket-message");
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** 末字符只翻最低位：32 / 64 字节的 base64url 末字符低位是填充位，解码后字节不变。 */
function flipPaddingBit(text: string): string {
  return text.slice(0, -1) + ALPHABET[ALPHABET.indexOf(text.at(-1)!) ^ 1]!;
}

function kekSecret(fill: number): string {
  return `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)))}`;
}

async function nodeKeys(): Promise<{ publicKey: string; signature: string }> {
  const keys = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicKey = toBase64Url(
    new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)),
  );
  const signature = toBase64Url(
    new Uint8Array(await crypto.subtle.sign("Ed25519", keys.privateKey, MESSAGE)),
  );
  return { publicKey, signature };
}

describe("桌面节点凭据 MAC（SIGLA-2245）", () => {
  it("签出的接入码 / 节点引用原样验回 user_id 与原文", async () => {
    const key = await deriveDesktopNodeKey(kekSecret(7));
    for (const raw of [RAW, NODE_ID]) {
      const token = await sealDesktopNodeToken(key, USER, raw);
      await expect(openDesktopNodeToken(key, token)).resolves.toEqual({ userId: USER, raw });
    }
  });

  it("只认规范 base64url：MAC 末字符只改填充位的变体也拒（SIGLA-2510）", async () => {
    const key = await deriveDesktopNodeKey(kekSecret(7));
    const token = await sealDesktopNodeToken(key, USER, RAW);
    await expect(openDesktopNodeToken(key, flipPaddingBit(token))).resolves.toBeNull();
  });
});

describe("桌面节点公钥 / 签名（SIGLA-2245）", () => {
  it("规范编码的公钥与签名验得过", async () => {
    const { publicKey, signature } = await nodeKeys();
    await expect(isDesktopNodePublicKey(publicKey)).resolves.toBe(true);
    await expect(verifyDesktopNodeSignature(publicKey, MESSAGE, signature)).resolves.toBe(true);
  });

  it("只认规范 base64url：公钥 / 签名末字符只改填充位的变体也拒（SIGLA-2510）", async () => {
    const { publicKey, signature } = await nodeKeys();
    const publicKeyTwin = flipPaddingBit(publicKey);
    await expect(isDesktopNodePublicKey(publicKeyTwin)).resolves.toBe(false);
    await expect(verifyDesktopNodeSignature(publicKeyTwin, MESSAGE, signature)).resolves.toBe(
      false,
    );
    await expect(
      verifyDesktopNodeSignature(publicKey, MESSAGE, flipPaddingBit(signature)),
    ).resolves.toBe(false);
    // 变体若放行，同一把公钥会落成两个指纹
    expect(await desktopNodeKeyFingerprint(publicKeyTwin)).not.toBe(
      await desktopNodeKeyFingerprint(publicKey),
    );
  });
});
