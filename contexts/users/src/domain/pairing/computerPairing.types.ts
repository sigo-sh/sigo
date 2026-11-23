import type { SignedExchangeBody } from "../sign-requests/signedExchangeBody";
import type {
  SignatureRsv,
  SignRequestKind,
  SignRequestStatus,
} from "../sign-requests/signRequest";

/**
 * 电脑本机出的码（ADR-0207 修订 2026-11-06）：`webSecret` 只在本机内存（不进二维码），登记、兑换、取消要它；
 * `pairingId` 由它推出（`pairingIdFromWebSecret`）。
 */
export interface IssuedPairing {
  readonly pairingId: string;
  /** 二维码内容：`<配对链接 origin>/pair/<pairingId>`。 */
  readonly pairUrl: string;
  readonly webSecret: string;
}

export type PairingWebStatus = "created" | "scanned" | "signed" | "redeemed" | "expired" | "voided";

/** 配对 socket 的一帧（server `pairingWebView`）：只有状态，不带账户 / 手机信息（ADR-0208 §2）。 */
export interface PairingWebFrame {
  readonly status: PairingWebStatus;
  readonly expiresAt: number;
  /** 作废原因：`cancelled` = Web 取消；`declined` = 手机取消。 */
  readonly reason?: "cancelled" | "declined";
}

/** 兑换出的设备会话 + 手机已签、由 Web 自己提交 HL 的 action。 */
export interface RedeemedPairing {
  /** 短期 access token：只在内存（ADR-0249）。 */
  readonly accessToken: string;
  readonly accessTokenExpiresAt: number;
  /** 轮换式 refresh token：本机只持久化它。 */
  readonly refreshToken: string;
  /** 会话到期（= 设备 agent 有效期）；刷新不延长，只有手机签名续期才延。 */
  readonly sessionExpiresAt: number;
  readonly sessionId: string;
  readonly userId: string;
  readonly client: "web" | "desktop";
  readonly agentName: string;
  readonly walletAddress: string;
  readonly actions: readonly SignedExchangeBody[];
}

/** 发起端看到的一条待签请求结局（server `initiatorView`）。 */
export interface InitiatedSignRequest {
  readonly requestId: string;
  readonly kind: SignRequestKind;
  readonly status: SignRequestStatus;
  readonly expiresAt: number;
  readonly signatures?: readonly SignatureRsv[];
}
