import { CredentialKekError, type Kek, type KekRing } from "./kekRing";

// 模型凭证的信封加密（ADR-0188 §2.3，SIGLA-1655）。两层 AES-256-GCM（WebCrypto，Worker / Node 同一份）：
//
//   Secrets Store KEK（账号级主密钥，按版本）
//     └─ AES-GCM 包裹 → dek_wrapped = iv(12) ‖ ct(32 + tag 16)   ← 每份凭证一把独立 DEK
//           └─ AES-GCM 加密 → key_ciphertext / key_nonce         ← 用户的 API key
//
// 两层的 AAD 都绑用途与所有者 `user_id`（连接凭据再绑连接 id，ADR-0289 §3）：密文被挪到别的所有者 DO、别的连接、别的用途下都解不开
//（防行搬运）。模型凭证的 AAD 保持 SIGLA-1655 原值不变，库里已有的密文照常能解。
// 删除凭证 = 删行，独立 DEK 随之消失；轮换 KEK 只需重包 DEK（`rewrapSealedKey`），不碰 key 密文。
//
// 🔒 明文 key 只在 `openSealedKey` 的返回值里存在，调用方用完即丢；本模块不打日志、错误消息不含任何材料。

/** 信封加密后的 API key / secret：AES-GCM(DEK, 明文) + 被 KEK 包裹的独立 DEK（ADR-0188）。 */
export interface SealedApiKey {
  readonly keyCiphertext: Uint8Array<ArrayBuffer>;
  readonly keyNonce: Uint8Array<ArrayBuffer>;
  readonly dekWrapped: Uint8Array<ArrayBuffer>;
  readonly kekVersion: number;
}

const KEY_BYTES = 32;
const IV_BYTES = 12;

/**
 * 信封的用途（AAD 按用途派生）：`model_credential` = BYOK 模型凭证；`connection_secret` = 连接的 OAuth token / key 材料
 *（SIGLA-2391）。
 */
export type EnvelopePurpose =
  | { readonly kind: "model_credential"; readonly ownerId: string }
  | { readonly kind: "connection_secret"; readonly ownerId: string; readonly connectionId: string };

export function sealApiKey(ring: KekRing, apiKey: string, ownerId: string): Promise<SealedApiKey> {
  return sealEnvelope(ring, apiKey, { kind: "model_credential", ownerId });
}

export function openSealedKey(
  ring: KekRing,
  sealed: SealedApiKey,
  ownerId: string,
): Promise<string> {
  return openEnvelope(ring, sealed, { kind: "model_credential", ownerId });
}

/** DEK 不在当前 KEK 版本下 ⇒ 用旧 KEK 解开、当前 KEK 重包；已是当前版本 ⇒ null（无需写库）。 */
export function rewrapSealedKey(
  ring: KekRing,
  sealed: SealedApiKey,
  ownerId: string,
): Promise<SealedApiKey | null> {
  return rewrapEnvelope(ring, sealed, { kind: "model_credential", ownerId });
}

/** 每次调用都生成新 DEK 与新 IV（ADR-0289 §3：token 刷新频繁重写，不在同一 DEK 下累计 IV）。 */
export async function sealEnvelope(
  ring: KekRing,
  plaintext: string,
  purpose: EnvelopePurpose,
): Promise<SealedApiKey> {
  const aad = aadOf(purpose);
  const dekRaw = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  const dek = await importDek(dekRaw, ["encrypt"]);
  const keyNonce = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const keyCiphertext = await encrypt(dek, keyNonce, encode(plaintext), aad.payload);
  const dekWrapped = await wrapDek(ring.current, dekRaw, aad.dek);
  dekRaw.fill(0);
  return { keyCiphertext, keyNonce, dekWrapped, kekVersion: ring.current.version };
}

export async function openEnvelope(
  ring: KekRing,
  sealed: SealedApiKey,
  purpose: EnvelopePurpose,
): Promise<string> {
  const aad = aadOf(purpose);
  const dekRaw = await unwrapDek(ring, sealed, aad.dek);
  const dek = await importDek(dekRaw, ["decrypt"]);
  dekRaw.fill(0);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: sealed.keyNonce, additionalData: aad.payload },
    dek,
    sealed.keyCiphertext,
  );
  return new TextDecoder().decode(plain);
}

export async function rewrapEnvelope(
  ring: KekRing,
  sealed: SealedApiKey,
  purpose: EnvelopePurpose,
): Promise<SealedApiKey | null> {
  if (sealed.kekVersion === ring.current.version) return null;
  const aad = aadOf(purpose);
  const dekRaw = await unwrapDek(ring, sealed, aad.dek);
  const dekWrapped = await wrapDek(ring.current, dekRaw, aad.dek);
  dekRaw.fill(0);
  return { ...sealed, dekWrapped, kekVersion: ring.current.version };
}

async function wrapDek(
  kek: Kek,
  dekRaw: Uint8Array<ArrayBuffer>,
  aad: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await encrypt(kek.key, iv, dekRaw, aad);
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return out;
}

async function unwrapDek(
  ring: KekRing,
  sealed: SealedApiKey,
  aad: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const kek = [ring.current, ring.previous].find((item) => item?.version === sealed.kekVersion);
  if (kek === undefined)
    throw new CredentialKekError(`credential KEK version ${sealed.kekVersion} is not configured`);
  const iv = sealed.dekWrapped.slice(0, IV_BYTES);
  const ct = sealed.dekWrapped.slice(IV_BYTES);
  const raw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    kek.key,
    ct,
  );
  return new Uint8Array(raw);
}

function importDek(raw: Uint8Array<ArrayBuffer>, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, usages);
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

/** 两层 AAD：密文层与 DEK 包裹层各一个标签，都含用途与所有者（连接凭据再含连接 id）。 */
function aadOf(purpose: EnvelopePurpose): {
  readonly payload: Uint8Array<ArrayBuffer>;
  readonly dek: Uint8Array<ArrayBuffer>;
} {
  if (purpose.kind === "model_credential") {
    // SIGLA-1655 原值，不能改：库里已有的模型凭证密文按它解。
    return {
      payload: encode(`sigla-bot/model-credential/v1/${purpose.ownerId}`),
      dek: encode(`sigla-bot/credential-dek/v1/${purpose.ownerId}`),
    };
  }
  const scope = `${purpose.ownerId}/${purpose.connectionId}`;
  return {
    payload: encode(`sigla-bot/connection-secret/v1/${scope}`),
    dek: encode(`sigla-bot/connection-secret-dek/v1/${scope}`),
  };
}

function encode(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}
