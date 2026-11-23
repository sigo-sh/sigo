export type UserErrorCode =
  | "VALIDATION_ERROR"
  | "INVALID_CURSOR"
  | "SESSION_INVALID"
  /** 刷新时会话已到期：mobile 闲置过期，或 web / desktop 到了设备 agent 有效期（ADR-0249）。 */
  | "SESSION_EXPIRED"
  /** refresh token 重用判被盗，会话已整体结束（ADR-0249 §2）。 */
  | "SESSION_COMPROMISED"
  | "CHALLENGE_INVALID"
  | "INVALID_SIGNATURE"
  | "USERNAME_REQUIRED"
  | "USER_NOT_FOUND"
  | "USERNAME_UNAVAILABLE"
  | "USERNAME_COOLDOWN"
  | "SESSION_NOT_FOUND"
  /** 头像超过 2 MB（SIGLA-1935）。 */
  | "PAYLOAD_TOO_LARGE"
  /** 头像魔数不是 JPG / PNG / WebP。 */
  | "UNSUPPORTED_IMAGE_TYPE"
  /** 续期凭据对不上（种类 / 发起会话 / agent 名 / 有效期 / 签名者），ADR-0207 §5。 */
  | "RENEWAL_INVALID";

export class UserError extends Error {
  readonly code: UserErrorCode;
  readonly retryAt: string | undefined;
  constructor(code: UserErrorCode, retryAt?: string) {
    super(code);
    this.name = "UserError";
    this.code = code;
    this.retryAt = retryAt;
  }
}
