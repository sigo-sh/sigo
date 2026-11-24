import { p256 } from "@noble/curves/nist.js";
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync } from "expo-crypto";
import { getItemAsync, setItemAsync, WHEN_UNLOCKED_THIS_DEVICE_ONLY } from "expo-secure-store";

import type { DeviceSigner } from "./connection.ts";

// 设备钥：P-256 私钥存在系统安全存储（Keychain「仅本机、解锁后」/ Android Keystore 加密）。
// 私钥会进 JS 内存，还不是 ADR-0002 要求的不可导出硬件钥；硬件化（Secure Enclave / StrongBox）另票。

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function storageKey(scope: string) {
  return `herdbeat.device.${await digestStringAsync(CryptoDigestAlgorithm.SHA256, scope)}`;
}

function signer(secret: Uint8Array): DeviceSigner {
  const publicKey = p256.getPublicKey(secret, false);
  return {
    key: {
      kty: "EC",
      crv: "P-256",
      x: base64url(publicKey.subarray(1, 33)),
      y: base64url(publicKey.subarray(33)),
    },
    // noble 默认先做 SHA-256、输出 r‖s（P1363），与 WebCrypto 的 ECDSA 签名同形。
    sign: (message) => p256.sign(message, secret),
  };
}

/** 读某个作用域（直连 origin 或中继环境）的设备钥；没有时返回 undefined。 */
export async function loadDevice(scope: string): Promise<DeviceSigner | undefined> {
  const stored = await getItemAsync(await storageKey(scope));
  return stored ? signer(Uint8Array.from(atob(stored), (char) => char.charCodeAt(0))) : undefined;
}

/** 读或新建设备钥。先落盘再使用：回执丢失时仍能以同一台已登记的设备重试。 */
export async function loadOrCreateDevice(scope: string): Promise<DeviceSigner> {
  const existing = await loadDevice(scope);
  if (existing) return existing;
  const secret = p256.utils.randomSecretKey(await getRandomBytesAsync(48));
  let binary = "";
  for (const byte of secret) binary += String.fromCharCode(byte);
  await setItemAsync(await storageKey(scope), btoa(binary), {
    keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return signer(secret);
}
