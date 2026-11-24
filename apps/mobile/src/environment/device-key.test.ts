import { createHash, createPublicKey, verify } from "node:crypto";

import { p256 } from "@noble/curves/nist.js";
import { beforeEach, describe, expect, test, vi } from "vitest";

// 设备钥（ADR-0002）：私钥在 Secure Enclave / Android Keystore 生成且不出硬件，JS 只拿到公钥和签名。
// 原生模块按平台行为做替身：按别名持久保存密钥，签名输出 X9.62 DER（SecKey 与 SHA256withECDSA 的格式）。
// 签名用 node:crypto 以出示的 JWK 独立验签（P1363），与 Access 的验签方式一致。

const native = vi.hoisted(() => ({
  keys: new Map<string, Uint8Array>(),
  report: { level: "secureEnclave", privateKeyExportable: false },
}));
const secureStore = vi.hoisted(() => new Map<string, string>());

vi.mock("../../modules/device-key/index.ts", () => {
  const describeKey = (secret: Uint8Array) => ({
    publicKey: btoa(String.fromCharCode(...p256.getPublicKey(secret, false))),
    ...native.report,
  });
  return {
    DeviceKeyNative: {
      getKey: async (alias: string) => {
        const secret = native.keys.get(alias);
        return secret ? describeKey(secret) : null;
      },
      getOrCreateKey: async (alias: string) => {
        const secret = native.keys.get(alias) ?? p256.utils.randomSecretKey();
        native.keys.set(alias, secret);
        return describeKey(secret);
      },
      sign: async (alias: string, message: string) => {
        const secret = native.keys.get(alias);
        if (!secret) throw new Error("missing key");
        const bytes = Uint8Array.from(atob(message), (char) => char.charCodeAt(0));
        return btoa(String.fromCharCode(...p256.sign(bytes, secret, { format: "der" })));
      },
    },
  };
});

vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => secureStore.get(key) ?? null,
  deleteItemAsync: async (key: string) => {
    secureStore.delete(key);
  },
}));

vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_algorithm: string, value: string) =>
    createHash("sha256").update(value).digest("hex"),
}));

const { loadDevice, loadOrCreateDevice } = await import("./device-key.ts");

/** HERD-43 起的旧软件钥存储键：`herdbeat.device.<作用域的 SHA-256 hex>`。 */
function legacyKey(scope: string) {
  return `herdbeat.device.${createHash("sha256").update(scope).digest("hex")}`;
}

function verifies(key: object, message: Uint8Array, signature: Uint8Array) {
  const publicKey = createPublicKey({ key: { ...key }, format: "jwk" });
  return verify("sha256", message, { key: publicKey, dsaEncoding: "ieee-p1363" }, signature);
}

const SCOPE = "relay:https://herdbeat.example|env-1";

beforeEach(() => {
  native.keys.clear();
  native.report = { level: "secureEnclave", privateKeyExportable: false };
  secureStore.clear();
});

describe("硬件设备钥", () => {
  test("新建的设备钥签名是 P1363 格式，能用出示的公钥验过", async () => {
    const device = await loadOrCreateDevice(SCOPE);
    // 多签几次，覆盖 DER 里 r/s 带前导 0x00 或短于 32 字节的情况。
    for (let index = 0; index < 64; index += 1) {
      const message = new TextEncoder().encode(`herdbeat-proof connect ${index}`);
      const signature = await device.sign(message);
      expect(signature).toHaveLength(64);
      expect(verifies(device.key, message, signature)).toBe(true);
    }
  });

  test("同一作用域再次读取得到同一把钥，不同作用域各自一把", async () => {
    const first = await loadOrCreateDevice(SCOPE);
    expect((await loadDevice(SCOPE))?.key).toEqual(first.key);
    expect((await loadOrCreateDevice(SCOPE)).key).toEqual(first.key);
    expect((await loadOrCreateDevice("relay:https://herdbeat.example|env-2")).key).not.toEqual(
      first.key,
    );
  });

  test("没有设备钥时 loadDevice 不会新建", async () => {
    expect(await loadDevice(SCOPE)).toBeUndefined();
    expect(native.keys.size).toBe(0);
  });

  test("旧的软件设备钥被删除，不再用于签名；之后换成新的硬件钥", async () => {
    const legacySecret = p256.utils.randomSecretKey();
    secureStore.set(legacyKey(SCOPE), btoa(String.fromCharCode(...legacySecret)));
    const legacyPublic = p256.getPublicKey(legacySecret, false);

    expect(await loadDevice(SCOPE)).toBeUndefined();
    expect(secureStore.has(legacyKey(SCOPE))).toBe(false);

    const device = await loadOrCreateDevice(SCOPE);
    const x = Buffer.from(device.key.x, "base64url");
    expect(x.equals(Buffer.from(legacyPublic.subarray(1, 33)))).toBe(false);
  });

  test("原生报告私钥可导出时拒绝使用，只有模拟器的钥串回退例外", async () => {
    native.report = { level: "trustedEnvironment", privateKeyExportable: true };
    await expect(loadOrCreateDevice(SCOPE)).rejects.toThrow("Device key is exportable");

    native.report = { level: "simulatorKeychain", privateKeyExportable: true };
    const device = await loadOrCreateDevice(SCOPE);
    const message = new TextEncoder().encode("herdbeat-proof grant");
    expect(verifies(device.key, message, await device.sign(message))).toBe(true);
  });

  test("原生公钥不是未压缩 P-256 点时失败关闭", async () => {
    native.keys.set("ignored", new Uint8Array());
    native.report = { level: "quantumVault", privateKeyExportable: false };
    await expect(loadOrCreateDevice(SCOPE)).rejects.toThrow("Invalid device key");
  });
});
