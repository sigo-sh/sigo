import {
  base64UrlToBytes,
  bytesToBase64Url,
  desktopApprovalMessage,
  desktopApproverPairingMessage,
  type DesktopApprovalDecision,
} from "../../domain/value-objects/desktop/desktopApproval";

// 审批手机的 WebCrypto 侧（规格 `docs/bot/desktop-node.md` §4.4，SIGLA-2252）：执行器（Node utilityProcess）与
// 所有者 DO（Workers）共用。手机端没有 `crypto.subtle`：它的 HMAC 与签名走原生层，规范字节仍取 `desktopApproval.ts`。

/** 未压缩 P-256 公钥（`04 ‖ X ‖ Y`，65 字节）的 base64url 长度。 */
const APPROVER_PUBLIC_KEY_LENGTH = 87;

/**
 * 审批手机的标识：公钥 SHA-256 前 16 字节的 base64url（22 字符）。DO 与执行器各自从公钥算，不信对端给的 id——
 * 同一部手机钉多台电脑时 id 相同（一部手机一把密钥）。
 */
export async function desktopApproverIdOf(approverPubKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(approverPubKey));
  return bytesToBase64Url(new Uint8Array(digest).slice(0, 16));
}

/** 公钥形状：87 字符 base64url、65 字节、`0x04` 开头，且能导入为 P-256。 */
export async function isDesktopApproverPublicKey(approverPubKey: string): Promise<boolean> {
  return (await importApproverKey(approverPubKey)) !== null;
}

/** 手机回传的 `mac`（常数时间比较由 WebCrypto `verify` 保证）：`k` / `mac` 形状不对一律 false。 */
export async function verifyDesktopApproverPairingMac(input: {
  readonly k: string;
  readonly nodeId: string;
  readonly approverPubKey: string;
  readonly mac: string;
}): Promise<boolean> {
  const key = await importPairingKey(input.k);
  const mac = base64UrlToBytes(input.mac);
  if (key === null || mac === null || mac.length !== 32) return false;
  return crypto.subtle.verify("HMAC", key, mac, desktopApproverPairingMessage(input));
}

/** 算 `mac`（测试替身与向量生成用；手机走原生）。 */
export async function desktopApproverPairingMac(input: {
  readonly k: string;
  readonly nodeId: string;
  readonly approverPubKey: string;
}): Promise<string> {
  const key = await importPairingKey(input.k);
  if (key === null) throw new Error("invalid pairing key");
  const mac = await crypto.subtle.sign("HMAC", key, desktopApproverPairingMessage(input));
  return bytesToBase64Url(new Uint8Array(mac));
}

/** 批准签名验签（P-256 ECDSA SHA-256，签名为原始 `r ‖ s` 的 base64url）：形状不对一律 false。 */
export async function verifyDesktopApprovalSignature(input: {
  readonly approverPubKey: string;
  readonly requestId: string;
  readonly nodeId: string;
  readonly actionHash: string;
  readonly decision: DesktopApprovalDecision;
  readonly ts: number;
  readonly signature: string;
}): Promise<boolean> {
  const key = await importApproverKey(input.approverPubKey);
  const signature = base64UrlToBytes(input.signature);
  if (key === null || signature === null || signature.length !== 64) return false;
  try {
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      signature,
      desktopApprovalMessage(input),
    );
  } catch {
    return false;
  }
}

/** 一次性扫码密钥 `k`：32 字节随机数的 base64url（执行器生成）。 */
export function newDesktopApproverPairingKey(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function importPairingKey(k: string): Promise<CryptoKey | null> {
  const raw = base64UrlToBytes(k);
  if (raw === null || raw.length !== 32) return null;
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function importApproverKey(approverPubKey: string): Promise<CryptoKey | null> {
  if (approverPubKey.length !== APPROVER_PUBLIC_KEY_LENGTH) return null;
  const raw = base64UrlToBytes(approverPubKey);
  if (raw === null || raw.length !== 65 || raw[0] !== 0x04) return null;
  try {
    return await crypto.subtle.importKey(
      "raw",
      raw,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
  } catch {
    return null;
  }
}
