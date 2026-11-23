import { describe, expect, it } from "vitest";

import {
  openEnvelope,
  openSealedKey,
  rewrapEnvelope,
  rewrapSealedKey,
  sealApiKey,
  sealEnvelope,
} from "./credentialEnvelope";
import { CredentialKekError, parseKek, type KekRing } from "./kekRing";

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const API_KEY = "sk-ant-api03-test-0000000000000000wxyz";

function kekSecret(version: number, fill: number): string {
  return `${version}:${btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)))}`;
}

async function ring(version = 1, fill = 7): Promise<KekRing> {
  return { current: await parseKek(kekSecret(version, fill)) };
}

describe("parseKek", () => {
  it("收 `<version>:<base64 32B>`，去掉首尾空白", async () => {
    const kek = await parseKek(` ${kekSecret(3, 1)}\n`);
    expect(kek.version).toBe(3);
  });

  it.each([
    ["没有版本", btoa("x".repeat(32))],
    ["版本 0", kekSecret(0, 1)],
    ["16 字节", `1:${btoa("x".repeat(16))}`],
    ["空串", ""],
  ])("拒绝 %s", async (_label, secret) => {
    await expect(parseKek(secret)).rejects.toBeInstanceOf(CredentialKekError);
  });
});

describe("sealApiKey / openSealedKey", () => {
  it("往返；密文不含明文；每次独立 DEK 与 nonce", async () => {
    const keys = await ring();
    const a = await sealApiKey(keys, API_KEY, OWNER);
    const b = await sealApiKey(keys, API_KEY, OWNER);
    expect(await openSealedKey(keys, a, OWNER)).toBe(API_KEY);
    expect(a.kekVersion).toBe(1);
    expect(a.dekWrapped).toHaveLength(12 + 32 + 16);
    expect(new TextDecoder().decode(a.keyCiphertext)).not.toContain("sk-ant");
    expect(a.dekWrapped).not.toEqual(b.dekWrapped);
    expect(a.keyNonce).not.toEqual(b.keyNonce);
  });

  it("AAD 绑所有者：挪到别的所有者解不开", async () => {
    const keys = await ring();
    const sealed = await sealApiKey(keys, API_KEY, OWNER);
    await expect(openSealedKey(keys, sealed, OTHER)).rejects.toThrow();
  });

  it("KEK 换了（同版本不同值）解不开；版本不在钥匙圈 → CredentialKekError", async () => {
    const sealed = await sealApiKey(await ring(1, 7), API_KEY, OWNER);
    await expect(openSealedKey(await ring(1, 8), sealed, OWNER)).rejects.toThrow();
    await expect(openSealedKey(await ring(2, 7), sealed, OWNER)).rejects.toBeInstanceOf(
      CredentialKekError,
    );
  });
});

describe("rewrapSealedKey（KEK 轮换）", () => {
  it("旧版本 DEK 被当前 KEK 重包，key 密文不动；之后不再需要旧 KEK", async () => {
    const old = await ring(1, 7);
    const sealed = await sealApiKey(old, API_KEY, OWNER);
    const rotating: KekRing = { current: (await ring(2, 9)).current, previous: old.current };

    const rewrapped = await rewrapSealedKey(rotating, sealed, OWNER);
    expect(rewrapped?.kekVersion).toBe(2);
    expect(rewrapped?.keyCiphertext).toEqual(sealed.keyCiphertext);
    expect(await openSealedKey({ current: rotating.current }, rewrapped!, OWNER)).toBe(API_KEY);
  });

  it("已是当前版本 → null", async () => {
    const keys = await ring();
    expect(await rewrapSealedKey(keys, await sealApiKey(keys, API_KEY, OWNER), OWNER)).toBeNull();
  });
});

describe("按用途传 AAD（SIGLA-2391，ADR-0289 §3）", () => {
  const TOKEN = '{"v":1,"accessToken":"ya29.secret","refreshToken":"1//refresh"}';
  const connection = (connectionId: string, ownerId = OWNER) =>
    ({ kind: "connection_secret", ownerId, connectionId }) as const;

  it("模型凭证的 AAD 不变：sealApiKey 封的，按 model_credential 用途能开；反之亦然", async () => {
    const keys = await ring();
    const legacy = await sealApiKey(keys, API_KEY, OWNER);
    expect(await openEnvelope(keys, legacy, { kind: "model_credential", ownerId: OWNER })).toBe(
      API_KEY,
    );
    const viaPurpose = await sealEnvelope(keys, API_KEY, {
      kind: "model_credential",
      ownerId: OWNER,
    });
    expect(await openSealedKey(keys, viaPurpose, OWNER)).toBe(API_KEY);
  });

  it("连接凭据绑所有者与连接：挪到别的连接 / 别的所有者 / 模型凭证用途下都解不开", async () => {
    const keys = await ring();
    const sealed = await sealEnvelope(keys, TOKEN, connection("c1"));
    expect(await openEnvelope(keys, sealed, connection("c1"))).toBe(TOKEN);
    await expect(openEnvelope(keys, sealed, connection("c2"))).rejects.toThrow();
    await expect(openEnvelope(keys, sealed, connection("c1", OTHER))).rejects.toThrow();
    await expect(openSealedKey(keys, sealed, OWNER)).rejects.toThrow();
  });

  it("每次写换新 DEK 与 IV；KEK 轮换按用途重包", async () => {
    const old = await ring(1, 7);
    const a = await sealEnvelope(old, TOKEN, connection("c1"));
    const b = await sealEnvelope(old, TOKEN, connection("c1"));
    expect(a.dekWrapped).not.toEqual(b.dekWrapped);
    expect(a.keyNonce).not.toEqual(b.keyNonce);
    const rotated: KekRing = {
      current: await parseKek(kekSecret(2, 9)),
      previous: old.current,
    };
    const rewrapped = await rewrapEnvelope(rotated, a, connection("c1"));
    expect(rewrapped?.kekVersion).toBe(2);
    expect(await openEnvelope({ current: rotated.current }, rewrapped!, connection("c1"))).toBe(
      TOKEN,
    );
  });
});
