import { z } from "zod";

import { kekMaterial } from "@sigla/shared-kernel/server";

import { CONNECT_CLIENTS } from "../../domain/connections/connectionDraft";

// OAuth 授权的加密 `state`（SIGLA-2391，ADR-0289 §4 第 3 步）：所有用户共用一个回调 `/connect/callback`，Worker 只靠 `state` 知道
// 该交给哪个所有者 DO、哪条草稿。`state` 是 AES-256-GCM 信封，密钥 = HKDF-SHA256(token MAC 根, `connect-oauth-state/v1`)——与
// WS ticket 同根、按用途隔离（同 `wsTicketSeal`，SIG-82）。加密而不只是签名：草稿 id、所有者 id 不出现在授权服务器与浏览器
// 历史里的明文 URL 上。
//
// 过期（10 分钟）在这里判；一次性（nonce）由所有者 DO 判（草稿里只存 nonce 的哈希，消费即作废）。

const HKDF_INFO = new TextEncoder().encode("sigla-bot/connect-oauth-state/v1");
const AAD = new TextEncoder().encode("sigla-bot/connect-oauth-state/v1");
const IV_BYTES = 12;
/** 形状闸：版本前缀 + base64url；上限防超长输入白白解密。 */
const STATE_PATTERN = /^v1\.([A-Za-z0-9_-]{40,1024})$/;

const StatePayloadSchema = z.strictObject({
  /** 所有者 user id（= 所有者 DO 名）。 */
  o: z.string().min(1).max(64),
  /** 草稿 id。 */
  d: z.string().min(1).max(64),
  /** 一次性 nonce 原文（base64url）。 */
  n: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  /** 预期 issuer（RFC 9207）。 */
  i: z.url(),
  /** 发起端。 */
  c: z.enum(CONNECT_CLIENTS),
  /** connector id。 */
  k: z.string().min(1).max(64),
  /** 过期时刻（epoch ms）。 */
  e: z.int().positive(),
});

export interface ConnectOAuthState {
  readonly ownerId: string;
  readonly draftId: string;
  readonly nonce: string;
  readonly issuer: string;
  readonly client: (typeof CONNECT_CLIENTS)[number];
  readonly connectorId: string;
  readonly expiresAt: number;
}

export type OpenedConnectOAuthState =
  | { readonly ok: true; readonly state: ConnectOAuthState }
  | { readonly ok: false; readonly reason: "malformed" | "expired" };

export async function deriveConnectStateKey(kekSecret: string): Promise<CryptoKey> {
  const { raw } = kekMaterial(kekSecret);
  const root = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: HKDF_INFO },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealConnectOAuthState(
  key: CryptoKey,
  state: ConnectOAuthState,
): Promise<string> {
  const payload = {
    o: state.ownerId,
    d: state.draftId,
    n: state.nonce,
    i: state.issuer,
    c: state.client,
    k: state.connectorId,
    e: state.expiresAt,
  } satisfies z.input<typeof StatePayloadSchema>;
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: AAD },
      key,
      new TextEncoder().encode(JSON.stringify(payload)),
    ),
  );
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return `v1.${toBase64Url(out)}`;
}

/**
 * 依次试各把 key（当前根派生的在前，轮换窗口里旧根派生的在后）。形状不对 / 解不开 / 内容不对 → `malformed`；过了有效期 →
 * `expired`。不区分「篡改」与「乱填」：都不给攻击者多余信号。
 */
export async function openConnectOAuthState(
  keys: readonly CryptoKey[],
  sealed: string,
  now: number,
): Promise<OpenedConnectOAuthState> {
  const match = STATE_PATTERN.exec(sealed);
  if (match === null) return { ok: false, reason: "malformed" };
  const bytes = fromBase64Url(match[1] as string);
  if (bytes === null || bytes.length <= IV_BYTES + 16) return { ok: false, reason: "malformed" };
  const iv = bytes.slice(0, IV_BYTES);
  const ct = bytes.slice(IV_BYTES);
  for (const key of keys) {
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, ct);
    } catch {
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return { ok: false, reason: "malformed" };
    }
    const parsed = StatePayloadSchema.safeParse(json);
    if (!parsed.success) return { ok: false, reason: "malformed" };
    const { o, d, n, i, c, k, e } = parsed.data;
    if (e <= now) return { ok: false, reason: "expired" };
    return {
      ok: true,
      state: {
        ownerId: o,
        draftId: d,
        nonce: n,
        issuer: i,
        client: c,
        connectorId: k,
        expiresAt: e,
      },
    };
  }
  return { ok: false, reason: "malformed" };
}

/** 一次性 nonce：32 字节随机，base64url（43 字符）。 */
export function newOAuthNonce(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** nonce 的哈希（草稿里只存它）：SHA-256 hex。 */
export async function hashOAuthNonce(nonce: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce)),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** PKCE（RFC 7636，S256）：verifier = 32 字节随机的 base64url（43 字符），challenge = base64url(SHA-256(verifier))。 */
export async function newPkcePair(): Promise<{
  readonly verifier: string;
  readonly challenge: string;
}> {
  const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  return { verifier, challenge: await pkceChallenge(verifier) };
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}
