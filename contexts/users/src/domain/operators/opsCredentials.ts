/**
 * 运营台认证的密码学原语（ADR-0369 §2 / §5 / §6）：OTP 生成、TOTP（RFC 6238）、恢复码、TOTP secret 的 AES-GCM 包裹。
 *
 * 纯函数 + WebCrypto（Worker 与 Node ≥ 20 都有），不依赖第三方库；明文 secret 与恢复码只在内存出现一次。
 * 落库值：OTP / challenge / 恢复码只存 SHA-256（由调用方的 `credentials.hash` 算），TOTP secret 只存 AES-GCM 密文。
 */

/** TOTP 参数（RFC 6238，ADR-0369 §2）：30 秒步长、SHA-1、6 位数字、±1 步窗口。 */
export const OPS_TOTP_DIGITS = 6;
export const OPS_TOTP_PERIOD_SECONDS = 30;
export const OPS_TOTP_WINDOW_STEPS = 1;
/** TOTP secret 的随机字节数（160 bit，与常见 authenticator 一致）。 */
const OPS_TOTP_SECRET_BYTES = 20;
/** 恢复码字母表：去掉易混的 I / O / 0 / 1。 */
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const RECOVERY_CODE_LENGTH = 10;
/** AES-GCM 的 IV 字节数（96 bit，RFC 5116 推荐）。 */
const AES_GCM_IV_BYTES = 12;
/** `OPS_CREDENTIAL_KEY` 解码后的字节数（base64 32 字节）。 */
const CREDENTIAL_KEY_BYTES = 32;

/** WebCrypto 的 `BufferSource` 要 `ArrayBuffer` 型（不是 `ArrayBufferLike`）；统一用本别名。 */
type Bytes = Uint8Array<ArrayBuffer>;

function randomBytes(length: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(length));
}

function bytesToBase64(bytes: Bytes): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Bytes | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(bytes: Bytes): string {
  let bits = 0;
  let buffer = 0;
  let output = "";
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32_ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return output;
}

function base32Decode(value: string): Bytes | null {
  const normalized = value.trim().toUpperCase().replaceAll("=", "").replaceAll(" ", "");
  if (normalized.length === 0) return null;
  let bits = 0;
  let buffer = 0;
  const output: number[] = [];
  for (const char of normalized) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) return null;
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >>> bits) & 0xff);
    }
  }
  return Uint8Array.from(output);
}

/** 6 位数字 OTP，拒绝采样避免 `% 10` 的低位偏差。 */
export function randomOpsOtpCode(): string {
  let code = "";
  while (code.length < 6) {
    for (const byte of randomBytes(6)) {
      if (byte >= 250) continue;
      code += String(byte % 10);
      if (code.length === 6) break;
    }
  }
  return code;
}

/** 新 TOTP secret（base32，authenticator 手输 / 二维码都用这一份）。 */
export function generateOpsTotpSecret(): string {
  return base32Encode(randomBytes(OPS_TOTP_SECRET_BYTES));
}

async function hmacSha1(keyBytes: Bytes, message: Bytes): Promise<Bytes> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
}

/** 某一时间步的 TOTP 码（RFC 6238）：动态截断 + 取模 10^digits。 */
async function totpCodeForCounter(keyBytes: Bytes, counter: number): Promise<string> {
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter), false);
  const digest = await hmacSha1(keyBytes, message);
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(binary % 10 ** OPS_TOTP_DIGITS).padStart(OPS_TOTP_DIGITS, "0");
}

export async function opsTotpCodeAt(secret: string, timeMs: number): Promise<string | null> {
  const keyBytes = base32Decode(secret);
  if (keyBytes === null) return null;
  // eslint-disable-next-line no-restricted-syntax -- TOTP 时间步是整数除法，不是金融取整
  const counter = Math.floor(timeMs / 1000 / OPS_TOTP_PERIOD_SECONDS);
  return totpCodeForCounter(keyBytes, counter);
}

/** 校验 TOTP 码，允许 ±`windowSteps` 步（默认 ±1，容忍客户端时钟漂移）。 */
export async function verifyOpsTotpCode(
  secret: string,
  code: string,
  timeMs: number,
  windowSteps: number = OPS_TOTP_WINDOW_STEPS,
): Promise<boolean> {
  if (!new RegExp(`^\\d{${OPS_TOTP_DIGITS}}$`).test(code)) return false;
  const keyBytes = base32Decode(secret);
  if (keyBytes === null) return false;
  // eslint-disable-next-line no-restricted-syntax -- TOTP 时间步是整数除法，不是金融取整
  const counter = Math.floor(timeMs / 1000 / OPS_TOTP_PERIOD_SECONDS);
  let matched = false;
  for (let step = counter - windowSteps; step <= counter + windowSteps; step += 1) {
    if (step < 0) continue;
    // 不用提前返回：五个候选都算完，避免按匹配位置泄露时间步。
    if ((await totpCodeForCounter(keyBytes, step)) === code) matched = true;
  }
  return matched;
}

/** 恢复码在哈希与比对前的唯一规范化：大写、去掉连字符与空白。 */
export function normalizeOpsRecoveryCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** 生成一条恢复码，展示形如 `ABCDE-FGHJK`（10 位，约 50 bit 熵）。 */
export function generateOpsRecoveryCode(): string {
  let raw = "";
  while (raw.length < RECOVERY_CODE_LENGTH) {
    for (const byte of randomBytes(RECOVERY_CODE_LENGTH)) {
      if (byte >= 224) continue;
      raw += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
      if (raw.length === RECOVERY_CODE_LENGTH) break;
    }
  }
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

/** 解码 `OPS_CREDENTIAL_KEY`：必须是 base64 的 32 字节；否则 null（调用方 503 fail closed）。 */
export function decodeOpsCredentialKey(value: string): Bytes | null {
  const bytes = base64ToBytes(value.trim());
  return bytes !== null && bytes.length === CREDENTIAL_KEY_BYTES ? bytes : null;
}

/** TOTP secret 的 AES-GCM 密文（base64 的 `iv || ciphertext+tag`），明文 secret 永不出服务端。 */
export async function encryptOpsSecret(secret: string, key: Bytes): Promise<string> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]),
    new TextEncoder().encode(secret),
  );
  const payload = new Uint8Array(iv.length + cipher.byteLength);
  payload.set(iv, 0);
  payload.set(new Uint8Array(cipher), iv.length);
  return bytesToBase64(payload);
}

/** 解不开一律抛错，由用例当作「凭据不可用」失败关闭，不区分密钥错 / 密文坏。 */
export async function decryptOpsSecret(ciphertext: string, key: Bytes): Promise<string> {
  const payload = base64ToBytes(ciphertext);
  if (payload === null || payload.length <= AES_GCM_IV_BYTES) throw new Error("OPS_SECRET_INVALID");
  const iv = payload.slice(0, AES_GCM_IV_BYTES);
  const body = payload.slice(AES_GCM_IV_BYTES);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]),
    body,
  );
  return new TextDecoder().decode(plaintext);
}
