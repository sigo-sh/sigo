import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { bytesToHex, hexToBytes } from "viem/utils";

import type { ToolNetwork } from "@sigla/agent-tooling";
import {
  CredentialKekError,
  kekMaterial,
  type Kek,
  type KekRing,
} from "@sigla/shared-kernel/server";

import type { Venue } from "../../domain/value-objects/venue";

// 委托 key 的信封加密（ADR-0217 §4，ADR-0188 §2.3）。三层，全 AES-256-GCM（WebCrypto）：
//
//   委托 KEK = HKDF(Secrets Store 委托根 DELEGATION_KEK, info = 用途标签)，版本随委托根
//     └─ 包裹 → 所有者 DEK（每所有者一份，`delegation_dek` 单行）
//           └─ 加密 → 委托 key 私钥（每（所有者, venue, 网络）一把，`delegations.key_ciphertext`）
//
// AAD 绑所有者 + venue + 网络 + 委托地址：密文挪到别的所有者 / 别的槽位里解不开。销毁 key = 把密文列置空。
// 委托根独立于凭证 KEK 与 token MAC 根（SIG-82，ADR-0320 §9），各自轮换；HKDF info 不变。
//
// 🔒 明文私钥只在 `generateDelegateKey` 与 `withDelegateAccount` 的调用栈里存在：不返回、不打日志、错误消息不含材料。
// 本模块只经 application 层的 DelegationService 使用；tool 层（domain/tools、application/{core,hl,web}）没有通路，
// 由 `toolLayerIsolation.test.ts` 守。

const HKDF_INFO = new TextEncoder().encode("sigla-bot/delegation-kek/v1");
const KEY_BYTES = 32;
const IV_BYTES = 12;

/** 被委托根派生的委托 KEK 包裹的所有者 DEK。 */
export interface WrappedOwnerDek {
  readonly dekWrapped: Uint8Array<ArrayBuffer>;
  readonly kekVersion: number;
}

/** 委托 key 私钥的密文（DEK 加密）。 */
export interface SealedDelegateKey {
  readonly keyCiphertext: Uint8Array<ArrayBuffer>;
  readonly keyNonce: Uint8Array<ArrayBuffer>;
}

/** 密文绑定的槽位：AAD 的一部分。 */
export interface DelegateKeyBinding {
  readonly ownerId: string;
  readonly venue: Venue;
  readonly network: ToolNetwork;
  readonly address: string;
}

/** 由委托根的 secret 原文派生委托 KEK（同版本号）。 */
export async function deriveDelegationKek(kekSecret: string): Promise<Kek> {
  const { version, raw } = kekMaterial(kekSecret);
  const root = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  raw.fill(0);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: HKDF_INFO },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { version, key };
}

/** 新建所有者 DEK（首次签发委托时）：只回包裹后的密文。 */
export async function createOwnerDek(ring: KekRing, ownerId: string): Promise<WrappedOwnerDek> {
  const dekRaw = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  try {
    return {
      dekWrapped: await wrap(ring.current, dekRaw, ownerId),
      kekVersion: ring.current.version,
    };
  } finally {
    dekRaw.fill(0);
  }
}

/** DEK 不在当前 KEK 版本下 ⇒ 用旧 KEK 解开、当前 KEK 重包；已是当前版本 ⇒ null。 */
export async function rewrapOwnerDek(
  ring: KekRing,
  dek: WrappedOwnerDek,
  ownerId: string,
): Promise<WrappedOwnerDek | null> {
  if (dek.kekVersion === ring.current.version) return null;
  const dekRaw = await unwrap(ring, dek, ownerId);
  try {
    return {
      dekWrapped: await wrap(ring.current, dekRaw, ownerId),
      kekVersion: ring.current.version,
    };
  } finally {
    dekRaw.fill(0);
  }
}

/** 生成一把新委托 key 并立刻加密：只回地址与密文，私钥不出本函数。 */
export async function generateDelegateKey(
  ring: KekRing,
  dek: WrappedOwnerDek,
  binding: Omit<DelegateKeyBinding, "address">,
  /** 测试 seam（断言日志 / 响应不含 key 材料要知道私钥）；生产装配绝不传入，随机源固定走 viem。 */
  generate: () => `0x${string}` = generatePrivateKey,
): Promise<{ readonly address: string; readonly sealed: SealedDelegateKey }> {
  // viem 的 `ByteArray` 标成 `Uint8Array<ArrayBufferLike>`，运行时恒为 `new Uint8Array(n)`（ArrayBuffer-backed）；
  // 只收窄类型、不拷贝——拷贝会多出一份 finally 清不到的私钥副本。
  const privateKey = hexToBytes(generate()) as Uint8Array<ArrayBuffer>;
  try {
    const address = privateKeyToAccount(bytesToHex(privateKey)).address.toLowerCase();
    const sealed = await withDek(ring, dek, binding.ownerId, async (dekKey) => {
      const keyNonce = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const keyCiphertext = await encrypt(
        dekKey,
        keyNonce,
        privateKey,
        keyAad({ ...binding, address }),
      );
      return { keyCiphertext, keyNonce };
    });
    return { address, sealed };
  } finally {
    privateKey.fill(0);
  }
}

/** 解出的委托账户（viem 本地账户）：只在 `withDelegateAccount` 的回调内有效。 */
export type DelegateAccount = PrivateKeyAccount;

/**
 * 解密委托 key、交给 `sign` 在 DO 内存里签一次。账户对象只在 `sign` 内有效：调用方不得把它存下来或传出 DO。
 * 解出的地址与绑定不符（密文被挪 / 绑定传错）直接抛。
 */
export async function withDelegateAccount<T>(
  ring: KekRing,
  dek: WrappedOwnerDek,
  sealed: SealedDelegateKey,
  binding: DelegateKeyBinding,
  sign: (account: PrivateKeyAccount) => Promise<T>,
): Promise<T> {
  const privateKey = await withDek(
    ring,
    dek,
    binding.ownerId,
    async (dekKey) =>
      new Uint8Array(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: sealed.keyNonce, additionalData: keyAad(binding) },
          dekKey,
          sealed.keyCiphertext,
        ),
      ),
  );
  try {
    const account = privateKeyToAccount(bytesToHex(privateKey));
    if (account.address.toLowerCase() !== binding.address.toLowerCase())
      throw new Error("delegate key does not match its binding");
    return await sign(account);
  } finally {
    privateKey.fill(0);
  }
}

async function withDek<T>(
  ring: KekRing,
  dek: WrappedOwnerDek,
  ownerId: string,
  run: (key: CryptoKey) => Promise<T>,
): Promise<T> {
  const dekRaw = await unwrap(ring, dek, ownerId);
  const key = await crypto.subtle.importKey("raw", dekRaw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  dekRaw.fill(0);
  return run(key);
}

async function wrap(
  kek: Kek,
  dekRaw: Uint8Array<ArrayBuffer>,
  ownerId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await encrypt(kek.key, iv, dekRaw, dekAad(ownerId));
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return out;
}

async function unwrap(
  ring: KekRing,
  dek: WrappedOwnerDek,
  ownerId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const kek = [ring.current, ring.previous].find((item) => item?.version === dek.kekVersion);
  if (kek === undefined)
    throw new CredentialKekError(`delegation KEK version ${dek.kekVersion} is not configured`);
  const raw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: dek.dekWrapped.slice(0, IV_BYTES), additionalData: dekAad(ownerId) },
    kek.key,
    dek.dekWrapped.slice(IV_BYTES),
  );
  return new Uint8Array(raw);
}

async function encrypt(
  key: CryptoKey,
  iv: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
  additionalData: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, data),
  );
}

function dekAad(ownerId: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`sigla-bot/delegation-dek/v1/${ownerId}`);
}

function keyAad(binding: DelegateKeyBinding): Uint8Array<ArrayBuffer> {
  const { ownerId, venue, network, address } = binding;
  return new TextEncoder().encode(
    `sigla-bot/delegate-key/v1/${ownerId}/${venue}/${network}/${address.toLowerCase()}`,
  );
}
