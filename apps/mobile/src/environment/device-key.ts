import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";

import { DeviceKeyNative, type NativeDeviceKey } from "../../modules/device-key/index.ts";
import type { DeviceSigner } from "./connection.ts";

// 设备钥（ADR-0002）：P-256 私钥在 iOS Secure Enclave / Android Keystore（优先 StrongBox）里生成，
// 不可导出；签名在硬件里完成，JS 只拿到公钥和签名。每个作用域（服务与环境，即每台电脑）一把。

const LEVELS = new Set<string>([
  "secureEnclave",
  "strongBox",
  "trustedEnvironment",
  "software",
  "simulatorKeychain",
]);

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64(value: string) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** 硬件钥别名：每个作用域一个。 */
async function aliasFor(scope: string) {
  return `sigo.device.${await digestStringAsync(CryptoDigestAlgorithm.SHA256, scope)}`;
}

/** 读一个 DER INTEGER，返回 32 字节定长大端值。 */
function readInteger(der: Uint8Array, offset: number): [Uint8Array, number] {
  const length = der[offset + 1];
  if (der[offset] !== 0x02 || length === undefined || length < 1 || length > 33)
    throw new Error("Invalid device key signature");
  let value = der.subarray(offset + 2, offset + 2 + length);
  if (value.length !== length) throw new Error("Invalid device key signature");
  while (value.length > 32 && value[0] === 0) value = value.subarray(1);
  if (value.length > 32) throw new Error("Invalid device key signature");
  const fixed = new Uint8Array(32);
  fixed.set(value, 32 - value.length);
  return [fixed, offset + 2 + length];
}

/** 原生签名是 X9.62 DER（SEQUENCE { r, s }）；Access 与 WebCrypto 要 r‖s（P1363）。 */
function derToP1363(der: Uint8Array) {
  if (der[0] !== 0x30 || der[1] !== der.length - 2) throw new Error("Invalid device key signature");
  const [r, next] = readInteger(der, 2);
  const [s, end] = readInteger(der, next);
  if (end !== der.length) throw new Error("Invalid device key signature");
  const signature = new Uint8Array(64);
  signature.set(r);
  signature.set(s, 32);
  return signature;
}

/**
 * 原生边界的返回值：未压缩 P-256 公钥、已知层级、私钥不可导出，否则失败关闭。
 * 唯一例外是 iOS 模拟器：没有 Secure Enclave，原生侧回退到钥串里的软件钥（真机不回退）。
 */
function signer(alias: string, native: NativeDeviceKey): DeviceSigner {
  const publicKey = fromBase64(native.publicKey);
  if (publicKey.length !== 65 || publicKey[0] !== 0x04 || !LEVELS.has(native.level))
    throw new Error("Invalid device key");
  if (native.privateKeyExportable && native.level !== "simulatorKeychain")
    throw new Error("Device key is exportable");
  return {
    key: {
      kty: "EC",
      crv: "P-256",
      x: base64url(publicKey.subarray(1, 33)),
      y: base64url(publicKey.subarray(33)),
    },
    sign: async (message) =>
      derToP1363(fromBase64(await DeviceKeyNative.sign(alias, toBase64(message)))),
  };
}

/** 读某个作用域（服务与环境）的设备钥；没有时返回 undefined，不新建。 */
export async function loadDevice(scope: string): Promise<DeviceSigner | undefined> {
  const alias = await aliasFor(scope);
  const existing = await DeviceKeyNative.getKey(alias);
  return existing ? signer(alias, existing) : undefined;
}

/** 读或新建设备钥。密钥生成即持久：回执丢失时仍能以同一台已登记的设备重试。 */
export async function loadOrCreateDevice(scope: string): Promise<DeviceSigner> {
  const existing = await loadDevice(scope);
  if (existing) return existing;
  const alias = await aliasFor(scope);
  return signer(alias, await DeviceKeyNative.getOrCreateKey(alias));
}
