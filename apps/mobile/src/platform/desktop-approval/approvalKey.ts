import type { DesktopApprovalDecision, DesktopApproverPairingCode } from "@sigla/execution-target";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  desktopApprovalMessage,
  desktopApproverPairingMessage,
  ecdsaDerToRaw,
} from "@sigla/execution-target/shell";

import type { ApprovalKeyHardware } from "../../../modules/sigla-approval-key/src";

/**
 * 手机这一侧的审批密钥（SIGLA-2252，规格 §4.4，ADR-0274 §5）：规范字节取 `@sigla/bot` 的跨端定义，签名 / HMAC 交原生层
 * （iOS Secure Enclave、Android StrongBox / TEE），这里只做编码转换。接缝 F 的手机签名器就是本文件（`approvalKey.test.ts`）。
 *
 * 一部手机一把钥，按「网络 × 用户」区分；这条手机会话结束时删掉（`forgetApproverKey`），DO 那边同时通知各台电脑删公钥。
 */

/** 原生层端口（标准 base64 入出；测试里用固定向量替身）。 */
export interface ApprovalKeyNative {
  publicKey(tag: string): Promise<{ publicKey: string; hardware: ApprovalKeyHardware }>;
  sign(tag: string, message: string): Promise<string>;
  hmacSha256(key: string, message: string): Promise<string>;
  deleteKey(tag: string): Promise<void>;
}

/** 审批密钥的标签：同一部手机上不同网络 / 不同用户各一把。 */
export function approverKeyTag(identity: { readonly apiOrigin: string; readonly userId: string }) {
  return `${identity.apiOrigin}|${identity.userId}`;
}

/**
 * 扫码钉住第 2 步：取（没有就生成）审批公钥，算 `mac = HMAC-SHA256(k, nodeId ‖ approverPubKey)`。
 * `k` 只在这一次调用里用，不落盘、不进日志。
 */
export async function approverPairingResponse(
  native: ApprovalKeyNative,
  tag: string,
  code: DesktopApproverPairingCode,
): Promise<{ approverPubKey: string; mac: string; hardware: ApprovalKeyHardware }> {
  const { publicKey, hardware } = await native.publicKey(tag);
  const approverPubKey = toBase64Url(publicKey);
  const key = base64UrlToBytes(code.k);
  if (key === null) throw new Error("invalid pairing code");
  const mac = await native.hmacSha256(
    toBase64(key),
    toBase64(desktopApproverPairingMessage({ nodeId: code.nodeId, approverPubKey })),
  );
  return { approverPubKey, mac: toBase64Url(mac), hardware };
}

/** 签一次批准（手机批准切片用）：原生回 DER，转成线格式原始 `r ‖ s` 的 base64url。 */
export async function signDesktopApproval(
  native: ApprovalKeyNative,
  tag: string,
  input: {
    readonly requestId: string;
    readonly nodeId: string;
    readonly actionHash: string;
    readonly decision: DesktopApprovalDecision;
    readonly ts: number;
  },
): Promise<string> {
  const der = base64UrlToBytes(
    toBase64Url(await native.sign(tag, toBase64(desktopApprovalMessage(input)))),
  );
  const raw = der === null ? null : ecdsaDerToRaw(der);
  if (raw === null) throw new Error("approval signature malformed");
  return bytesToBase64Url(raw);
}

function toBase64(bytes: Uint8Array): string {
  const url = bytesToBase64Url(bytes);
  return url.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (url.length % 4)) % 4);
}

function toBase64Url(base64: string): string {
  return base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
