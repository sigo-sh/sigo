import { sha256 } from "@noble/hashes/sha2.js";
import {
  joinEnvironment as joinWith,
  type DeviceSigner,
  type EnvironmentPost,
  type GrantIssuer,
} from "@sigo/access/client";
import type { DeviceLabel } from "@sigo/access/contract";
import { AccountSessionExpired, GrantRefused } from "@sigo/accounts/client";

// 接入环境（ADR-0002）：流程与桌面主进程共用 @sigo/access/client，手机这里只绑上 noble 的 SHA-256
// 和账号服务的拒签错误。

export {
  AccessRefused,
  ApprovalPending,
  proveDevice,
  type AccessRefusal,
  type GrantIssuer,
  type WaitingApproval,
} from "@sigo/access/client";

/** 经中继接入时核对码要用的环境公钥。 */
export interface ApprovalContext {
  pin(signal: AbortSignal): Promise<string>;
}

/**
 * 接入环境：已受信设备凭自己的密钥连接；连接被拒时向账号服务申请 grant 并在
 * 端到端加密隧道里兑换，之后这台设备就是受信设备，下次直接连接。
 */
export function joinEnvironment(
  post: EnvironmentPost,
  device: DeviceSigner,
  issueGrant: GrantIssuer,
  signal: AbortSignal,
  /** 兑换 grant 时自报的名称与类型，只用于电脑上的设备列表辨认。 */
  label?: DeviceLabel,
  approval?: ApprovalContext,
): Promise<void> {
  return joinWith(post, device, signal, {
    sha256,
    issueGrant,
    refusesGrant: (error) =>
      error instanceof GrantRefused || error instanceof AccountSessionExpired,
    label,
    pin: approval && ((pinSignal) => approval.pin(pinSignal)),
  });
}
