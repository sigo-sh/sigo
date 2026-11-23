// Routine webhook 地址的路径令牌（ADR-0305 §2 / §3，SIGLA-2439）。形状照搬桌面节点 seal（`desktopNodeSeal.ts`）：
//
//   POST <WEBHOOK_PUBLIC_ORIGIN>/v<n>/<user_id>.<raw>.<mac>
//
// - `raw` = 32 字节随机数的 base64url（43 字符）；`mac` = HMAC-SHA256(key_n, `${user_id}.${raw}`)。
// - MAC key **独立于凭证 KEK**：带版本号的 Worker secret 环 `ROUTINE_WEBHOOK_MAC_KEYS`（JSON `{ "<n>": "<base64url 32 字节>" }`），
//   不从 KEK 做 HKDF 派生——常规 KEK 轮换不应让粘在外部系统里的 URL 失效。路径段 `/v<n>/` 即 key 版本；新令牌签在最高版本上，
//   旧版本照验，只有怀疑泄露才从环里退役。
// - Worker 常数时间验 MAC，通过后才按 `user_id` 进所有者 DO；DO 只存 `SHA-256(raw)`，按哈希找 Routine。
// 🔒 令牌是凭据：本文件的任何结果都不许进日志 / metrics / 错误信封。

import { fromBase64Url, fromCanonicalBase64Url, toBase64Url } from "@sigla/shared-kernel/server";

const PATH_PATTERN =
  /^\/v([1-9]\d{0,2})\/([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** 解好的 MAC key 环：版本 → key；`current` = 新令牌签用的最高版本。 */
export interface RoutineWebhookKeyRing {
  readonly keys: ReadonlyMap<number, CryptoKey>;
  readonly current: number;
}

/** 解析 `ROUTINE_WEBHOOK_MAC_KEYS`；缺失 / 坏形状 → null（入口按「谁都过不了 MAC」处理，生成地址报服务不可用）。 */
export async function importRoutineWebhookKeyRing(
  secret: string | undefined,
): Promise<RoutineWebhookKeyRing | null> {
  if (secret === undefined || secret.trim() === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(secret) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const keys = new Map<number, CryptoKey>();
  for (const [version, material] of Object.entries(parsed as Record<string, unknown>)) {
    if (!/^[1-9]\d{0,2}$/.test(version) || typeof material !== "string") return null;
    if (!KEY_PATTERN.test(material)) return null;
    const raw = fromBase64Url(material);
    if (raw.length !== 32) return null;
    keys.set(
      Number(version),
      await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [
        "sign",
        "verify",
      ]),
    );
  }
  if (keys.size === 0) return null;
  return { keys, current: Math.max(...keys.keys()) };
}

/** 签发一把新令牌：返回 URL 路径（`/v<n>/<user_id>.<raw>.<mac>`）与 `raw`（调用方只存它的哈希与末 4 位）。 */
export async function issueRoutineWebhookToken(
  ring: RoutineWebhookKeyRing,
  userId: string,
): Promise<{ readonly path: string; readonly raw: string }> {
  const raw = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const key = ring.keys.get(ring.current)!;
  const mac = await crypto.subtle.sign("HMAC", key, signed(userId, raw));
  return {
    path: `/v${String(ring.current)}/${userId}.${raw}.${toBase64Url(new Uint8Array(mac))}`,
    raw,
  };
}

/** 验路径令牌（常数时间 MAC）；形状不对 / 版本不在环里 / MAC 不符 → null。 */
export async function openRoutineWebhookPath(
  ring: RoutineWebhookKeyRing | null,
  path: string,
): Promise<{ readonly userId: string; readonly raw: string } | null> {
  const match = PATH_PATTERN.exec(path);
  if (ring === null || match === null) return null;
  const [, version, userId, raw, mac] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
  ];
  const key = ring.keys.get(Number(version));
  if (key === undefined) return null;
  // 43 字符 base64url 的末字符低 2 位是填充、解码时被丢弃：只认规范编码，免得同一把令牌有 4 种写法都能过
  const macBytes = fromCanonicalBase64Url(mac);
  if (macBytes === null || fromCanonicalBase64Url(raw) === null) return null;
  const ok = await crypto.subtle.verify("HMAC", key, macBytes, signed(userId, raw));
  return ok ? { userId, raw } : null;
}

/** DO 存的令牌哈希：`SHA-256(raw)` 的十六进制。 */
export async function routineWebhookTokenHash(raw: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(raw));
}

/** 字节的 SHA-256 十六进制：令牌哈希、入件体指纹（`bodySha256`）共用。 */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function signed(userId: string, raw: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${userId}.${raw}`);
}
