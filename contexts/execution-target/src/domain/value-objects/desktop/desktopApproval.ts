// 审批手机与审批密钥的跨端约定（规格 `docs/bot/desktop-node.md` §4.4，ADR-0274 §5 / ADR-0275 §5，SIGLA-2252）。
//
// 三端（手机签名器、桌面执行器、所有者 DO）逐字节共用这里的定义——任何一端各写一份都会在某天对不上：
// - 扫码钉住：电脑上的二维码 `{ nodeId, nodePubKey, k }`，手机回传 `mac = HMAC-SHA256(k, 钉住消息)`；
// - 每次批准：手机用审批密钥（P-256，Secure Enclave / StrongBox）签批准消息，执行器验签；
// - 签名线格式：IEEE P1363 原始 `r ‖ s`（64 字节）的 base64url。手机原生层回 DER，经 `ecdsaDerToRaw` 转。
//
// 零运行时依赖（纯函数）：经 `.` 门进两壳、经 `/server` 门进 apps/bot 与执行器。WebCrypto 验签 / HMAC 在
// `infrastructure/crypto/desktopApprovalCrypto.ts`（手机端没有 `crypto.subtle`，HMAC 走原生）。

/** 扫码钉住的有效期（规格 §4.4：二维码 2 分钟过期）；确认窗与它同一期限。 */
export const DESKTOP_APPROVER_PAIRING_TTL_MS = 120_000;

/** 批准签名的时间窗：`ts` 与执行器时钟相差 ≤ 120 s（规格 §4.4）。 */
export const DESKTOP_APPROVAL_SKEW_MS = 120_000;

/** 一台电脑最多钉住的审批手机数（镜像 schema 同值）。 */
export const DESKTOP_APPROVERS_MAX = 20;

/** 审批手机名上限（字符）：手机型号 / 用户起的名字，展示在加固确认窗与三端列表里。 */
export const DESKTOP_APPROVER_NAME_MAX = 64;

/** 手机上的两个选项（手机上不能打开信任，规格 §4.3）。 */
export type DesktopApprovalDecision = "allow_once" | "deny";

const QR_VERSION = "sigla-approver/1";
const B64URL = /^[A-Za-z0-9_-]+$/;

/** 二维码里的东西：`k` 只走屏幕与摄像头，DO 看不到。 */
export interface DesktopApproverPairingCode {
  readonly nodeId: string;
  /** 节点 Ed25519 公钥（raw 32 字节 base64url）：手机记下它，便于以后核对是哪台电脑。 */
  readonly nodePubKey: string;
  /** 32 字节随机数的 base64url（43 字符）。 */
  readonly k: string;
  /** 过期时刻（epoch ms）：手机据此先行提示，权威仍在执行器。 */
  readonly expiresAt: number;
}

/** 电脑上显示的二维码内容（JSON，短键）。 */
export function encodeDesktopApproverPairingCode(code: DesktopApproverPairingCode): string {
  return JSON.stringify({
    v: QR_VERSION,
    n: code.nodeId,
    p: code.nodePubKey,
    k: code.k,
    e: code.expiresAt,
  });
}

/** 手机扫到的码：不是审批手机码 / 形状不对 → null（调用方当「不是 Sigla 的码」处理）。 */
export function decodeDesktopApproverPairingCode(text: string): DesktopApproverPairingCode | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { v, n, p, k, e } = value as Record<string, unknown>;
  if (v !== QR_VERSION) return null;
  if (typeof n !== "string" || n === "" || n.length > 128) return null;
  if (typeof p !== "string" || p.length !== 43 || !B64URL.test(p)) return null;
  if (typeof k !== "string" || k.length !== 43 || !B64URL.test(k)) return null;
  if (typeof e !== "number" || !Number.isSafeInteger(e) || e <= 0) return null;
  return { nodeId: n, nodePubKey: p, k, expiresAt: e };
}

/**
 * 扫码钉住的 HMAC 输入（规格 §4.4 的 `nodeId ‖ approverPubKey`）：域分隔前缀 + 按行。
 * `approverPubKey` = 未压缩 P-256 公钥（65 字节 `04 ‖ X ‖ Y`）的 base64url。
 */
export function desktopApproverPairingMessage(input: {
  readonly nodeId: string;
  readonly approverPubKey: string;
}): Uint8Array<ArrayBuffer> {
  return utf8(`sigla-desktop-approver-pair/v1\n${input.nodeId}\n${input.approverPubKey}`);
}

/** 批准签名的规范字节（规格 §4.4 `{ requestId, nodeId, actionHash, decision, ts }`）：域分隔前缀 + 按行。 */
export function desktopApprovalMessage(input: {
  readonly requestId: string;
  readonly nodeId: string;
  readonly actionHash: string;
  readonly decision: DesktopApprovalDecision;
  readonly ts: number;
}): Uint8Array<ArrayBuffer> {
  return utf8(
    `sigla-desktop-approval/v1\n${input.requestId}\n${input.nodeId}\n${input.actionHash}\n${input.decision}\n${String(input.ts)}`,
  );
}

/** 审批手机名：去首尾空白、合并空白、截断；空 → `Phone`。 */
export function desktopApproverName(requested: string): string {
  const name = requested.trim().replace(/\s+/g, " ");
  const chars = Array.from(name === "" ? "Phone" : name);
  return chars.length <= DESKTOP_APPROVER_NAME_MAX
    ? chars.join("")
    : chars.slice(0, DESKTOP_APPROVER_NAME_MAX).join("").trimEnd();
}

/**
 * P-256 ECDSA 签名 DER（`SEQUENCE { INTEGER r, INTEGER s }`，iOS / Android 原生层的输出）→ 原始 `r ‖ s` 64 字节。
 * 形状不对 / 整数超 32 字节 → null。
 */
export function ecdsaDerToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  let offset = 0;
  const byte = () => (offset < der.length ? der[offset++]! : -1);
  if (byte() !== 0x30) return null;
  const total = byte();
  if (total < 0 || total & 0x80 || total !== der.length - 2) return null;
  const integer = (): Uint8Array | null => {
    if (byte() !== 0x02) return null;
    const length = byte();
    if (length <= 0 || length & 0x80 || offset + length > der.length) return null;
    let value = der.subarray(offset, offset + length);
    offset += length;
    while (value.length > 1 && value[0] === 0) value = value.subarray(1);
    return value.length > 32 ? null : value;
  };
  const r = integer();
  const s = integer();
  if (r === null || s === null || offset !== der.length) return null;
  const raw = new Uint8Array(64);
  raw.set(r, 32 - r.length);
  raw.set(s, 64 - s.length);
  return raw;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** base64url → 字节；非法字符 → null。 */
export function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> | null {
  if (!B64URL.test(text)) return null;
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function utf8(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}
