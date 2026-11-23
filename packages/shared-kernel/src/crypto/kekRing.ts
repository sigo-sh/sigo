// KEK 钥匙圈原语（Secrets Store 的 `<version>:<base64 32 字节>` 值 → AES-GCM 主密钥，按版本轮换）。SIG-87 从 bot 的
// `credentialEnvelope.ts` 下沉：bot 的凭证信封与 trade-execution 的委托 key 托管各自按用途派生、共用同一份格式与校验（SIG-78 未决 1）。
// 🔒 本模块不打日志、错误消息不含任何材料。

/** Secrets Store 里 KEK 的值格式：`<version>:<base64 编码的 32 字节>`，版本是正整数、随轮换递增。 */
const KEK_PATTERN = /^([1-9][0-9]{0,8}):([A-Za-z0-9+/]{43}=)$/;
const KEY_BYTES = 32;

export interface Kek {
  readonly version: number;
  readonly key: CryptoKey;
}

/**
 * 可用的 KEK：`current` 加密新凭证；`previous` 只在轮换窗口内存在，用来解开还没重包的旧 DEK。
 */
export interface KekRing {
  readonly current: Kek;
  readonly previous?: Kek;
}

/** KEK 缺失 / 格式不对 / 版本对不上——运维配置问题，不是用户的错。 */
export class CredentialKekError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialKekError";
  }
}

export async function parseKek(secret: string): Promise<Kek> {
  const { version, raw } = kekMaterial(secret);
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return { version, key };
}

/** KEK 原始材料：只给按用途派生的密钥用（bot 的 `wsTicketSeal`、trade-execution 的委托 KEK 经 HKDF 按用途隔离）。 */
export function kekMaterial(secret: string): {
  readonly version: number;
  readonly raw: Uint8Array<ArrayBuffer>;
} {
  const match = KEK_PATTERN.exec(secret.trim());
  if (!match) throw new CredentialKekError("credential KEK must be `<version>:<base64 32 bytes>`");
  const [, version, encoded] = match as unknown as [string, string, string];
  const raw = base64ToBytes(encoded);
  if (raw.length !== KEY_BYTES) throw new CredentialKekError("credential KEK must be 32 bytes");
  return { version: Number.parseInt(version, 10), raw };
}

function base64ToBytes(encoded: string): Uint8Array<ArrayBuffer> {
  const binary = atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}
