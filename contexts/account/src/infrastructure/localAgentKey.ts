import { bytesToHex, hexToBytes, isAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { asAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";

export interface AgentKeyRecord {
  readonly version: 1;
  readonly address: Address;
  readonly ciphertext: Uint8Array<ArrayBuffer>;
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly wrappingKey: CryptoKey;
}

export interface AgentKeyStorage {
  readonly get: (key: string) => Promise<AgentKeyRecord | undefined>;
  readonly update: (
    key: string,
    updater: (record: AgentKeyRecord | undefined) => AgentKeyRecord,
  ) => Promise<AgentKeyRecord>;
}

export interface LoadOrCreateAgentKeyOptions {
  readonly storage: AgentKeyStorage;
  readonly storageKey: string;
  readonly crypto?: Crypto;
  readonly generatePrivateKey?: () => Uint8Array;
}

export interface ReplaceAgentKeyOptions extends LoadOrCreateAgentKeyOptions {
  readonly previousAddress: Address;
}

function isAesGcmWrappingKey(value: unknown): value is CryptoKey {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as {
    readonly type?: unknown;
    readonly extractable?: unknown;
    readonly algorithm?: { readonly name?: unknown };
    readonly usages?: unknown;
  };
  return (
    candidate.type === "secret" &&
    candidate.extractable === false &&
    candidate.algorithm?.name === "AES-GCM" &&
    Array.isArray(candidate.usages) &&
    candidate.usages.includes("decrypt")
  );
}

export function isAgentKeyRecord(value: unknown): value is AgentKeyRecord {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<AgentKeyRecord>;
  return (
    candidate.version === 1 &&
    typeof candidate.address === "string" &&
    isAddress(candidate.address) &&
    candidate.ciphertext instanceof Uint8Array &&
    candidate.ciphertext.byteLength === 48 &&
    candidate.iv instanceof Uint8Array &&
    candidate.iv.byteLength === 12 &&
    isAesGcmWrappingKey(candidate.wrappingKey)
  );
}

export async function createEncryptedAgentKey(
  crypto: Crypto,
  generateKey: () => Uint8Array,
): Promise<AgentKeyRecord> {
  // 生成器（默认 viem `hexToBytes`）类型标成 `Uint8Array<ArrayBufferLike>`，运行时恒为 ArrayBuffer-backed；
  // 只收窄类型、不拷贝——拷贝会多出一份 finally 清不到的私钥副本。
  const privateKey = generateKey() as Uint8Array<ArrayBuffer>;
  try {
    const address = asAddress(privateKeyToAccount(bytesToHex(privateKey)).address);
    const wrappingKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrappingKey, privateKey),
    );

    return { version: 1, address, ciphertext, iv, wrappingKey };
  } finally {
    privateKey.fill(0);
  }
}

export async function decryptAgentPrivateKeyWith(
  record: AgentKeyRecord,
  crypto: Crypto = globalThis.crypto,
): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: record.iv },
      record.wrappingKey,
      record.ciphertext,
    ),
  );
}

export async function loadOrCreateAgentKeyWith({
  storage,
  storageKey,
  crypto = globalThis.crypto,
  generatePrivateKey: generateKey = () => hexToBytes(generatePrivateKey()),
}: LoadOrCreateAgentKeyOptions): Promise<AgentKeyRecord> {
  const candidate = await createEncryptedAgentKey(crypto, generateKey);
  return storage.update(storageKey, (existing) => existing ?? candidate);
}

export function loadAgentKeyWith(
  storage: AgentKeyStorage,
  storageKey: string,
): Promise<AgentKeyRecord | undefined> {
  return storage.get(storageKey);
}

export async function replaceAgentKeyWith({
  storage,
  storageKey,
  previousAddress,
  crypto = globalThis.crypto,
  generatePrivateKey: generateKey = () => hexToBytes(generatePrivateKey()),
}: ReplaceAgentKeyOptions): Promise<AgentKeyRecord> {
  const candidate = await createEncryptedAgentKey(crypto, generateKey);
  return storage.update(storageKey, (existing) => {
    if (!existing || normalizeAddress(existing.address) === normalizeAddress(previousAddress)) {
      return candidate;
    }
    return existing;
  });
}
