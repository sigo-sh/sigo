/**
 * builderSigning — Polymarket **Builder API key** 的每请求 HMAC 签名（`remoteBuilderSigning` 契约）。
 *
 * 🔴 **逐字节复刻 `@polymarket/client` 的 `hmac.ts`（`buildHmacSignature`）**——签名算法由 relayer
 * 校验，差一个字节就整条鉴权失败。故：
 * - `message = timestamp + method + path + (body ?? "")`（纯字符串拼接，无分隔符）；
 * - `key = base64decode(secret)`（先按 SDK 的 sanitize 规则清洗）；
 * - HMAC-SHA256 → base64url（`+`→`-`、`/`→`_`，**padding `=` 保留**）。
 *
 * 平台 = CF Worker，用原生 `crypto.subtle`（无需引任何包）。**密钥只在 Worker `env`，永不进 bundle**
 * （ADR-0068 决策 3）。React-free、零副作用（`timestamp` 注入，便于测试与确定性）。
 */

/** Builder API key 三元组（ADR-0068：`{key, secret, passphrase}`，来自 relayer `/auth/builder-api-key`）。 */
export interface BuilderCredentials {
  readonly apiKey: string;
  /** base64 编码的 HMAC 密钥（签名前 base64decode）。 */
  readonly secret: string;
  readonly passphrase: string;
}

/** SDK 的 `remoteBuilderSigning` 端点入参：一个待签的 relayer 请求。 */
export interface BuilderSignRequest {
  readonly method: string;
  readonly path: string;
  /** GET 无 body ⇒ `undefined`（不参与拼接，与 SDK 一致）。 */
  readonly body?: string;
}

/** 端点返回的四字段（`RemoteBuilderSigningResponseSchema`：SDK 逐字段透传到 relayer header）。 */
export interface BuilderSignHeaders {
  readonly POLY_BUILDER_API_KEY: string;
  readonly POLY_BUILDER_TIMESTAMP: string;
  readonly POLY_BUILDER_PASSPHRASE: string;
  readonly POLY_BUILDER_SIGNATURE: string;
}

/** 按 SDK 规则把 base64（含 url-safe / 脏字符）清洗后解码为字节。 */
function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const sanitized = base64
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .replace(/[^A-Za-z0-9+/=]/g, "");
  const binary = atob(sanitized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** base64 → base64url：`+`→`-`、`/`→`_`（**padding 保留**，与 SDK `toUrlSafeBase64` 一致）。 */
function toUrlSafeBase64(value: string): string {
  return value.replace(/\+/g, "-").replace(/\//g, "_");
}

/** 算一个请求的 HMAC-SHA256 签名（base64url）。与 SDK `buildHmacSignature` 等价。 */
export async function buildHmacSignature(
  secret: string,
  timestamp: number,
  method: string,
  path: string,
  body?: string,
): Promise<string> {
  const message = `${timestamp}${method}${path}${body ?? ""}`;
  const key = await crypto.subtle.importKey(
    "raw",
    base64ToBytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return toUrlSafeBase64(bytesToBase64(signature));
}

/**
 * 签一个 builder 请求 → 四个 `POLY_BUILDER_*` header。
 * `timestamp`（Unix 秒）注入：Worker 传 `Math.floor(Date.now()/1000)`，测试传固定值。
 */
export async function signBuilderRequest(
  creds: BuilderCredentials,
  request: BuilderSignRequest,
  timestamp: number,
): Promise<BuilderSignHeaders> {
  const signature = await buildHmacSignature(
    creds.secret,
    timestamp,
    request.method,
    request.path,
    request.body,
  );
  return {
    POLY_BUILDER_API_KEY: creds.apiKey,
    POLY_BUILDER_TIMESTAMP: `${timestamp}`,
    POLY_BUILDER_PASSPHRASE: creds.passphrase,
    POLY_BUILDER_SIGNATURE: signature,
  };
}
