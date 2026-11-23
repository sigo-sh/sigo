/**
 * 用户 API 的客户端错误分类（SIGLA-1631）。
 *
 * 🔒 只装**语义**，不装响应体 / token / 服务端原文：错误会被打日志 / 上报 / 传给 UI，
 * 装进去就等于把凭据或不可信字符串写进可观测面。
 *
 * 分档判据是「用户能做什么」，不是 HTTP 状态码本身：
 * - `unauthorized`：会话明确失效 ⇒ 清对应会话；
 * - `rate-limited` / `network` / `server` / `unavailable`：临时失败 ⇒ 保留当次已读资料只读展示；
 * - `validation` / `not-found`：请求本身有问题 ⇒ 不重试；
 * - `malformed`：响应缺必需字段 / 类型错 / 身份错配 ⇒ 安全失败，不写入任何状态。
 */
export type UserApiErrorKind =
  | "unauthorized"
  | "rate-limited"
  | "validation"
  | "not-found"
  | "unavailable"
  | "server"
  | "network"
  | "malformed"
  | "unknown";

/**
 * 允许向上层暴露的服务端业务码（allowlist）。
 *
 * 🔴 服务端 `{error}` 是不可信输入：只有这张表里的**已知**码才进错误对象；其他字符串一律丢弃，
 * 既避免把原文引到日志 / 上报，也避免调用方对未知码做权限或流程判断。
 */
export const USER_API_SERVER_CODES = [
  "VALIDATION_ERROR",
  "INVALID_CURSOR",
  "SELF_FOLLOW",
  "SELF_BLOCK",
  "FOLLOW_UNAVAILABLE",
  "SESSION_INVALID",
  "SESSION_EXPIRED",
  "SESSION_COMPROMISED",
  "CHALLENGE_INVALID",
  "INVALID_SIGNATURE",
  "USERNAME_REQUIRED",
  "USER_NOT_FOUND",
  "USERNAME_UNAVAILABLE",
  "USERNAME_COOLDOWN",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
  "METHOD_NOT_ALLOWED",
  "UNSUPPORTED_MEDIA_TYPE",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_IMAGE_TYPE",
  "INTERNAL_ERROR",
  "ROUTE_NOT_FOUND",
  // 扫码配对 / 设备会话 / 手机待签请求（ADR-0207）
  "SESSION_NOT_FOUND",
  "PAIRING_NOT_FOUND",
  "PAIRING_EXPIRED",
  "PAIRING_CLOSED",
  "PAIRING_ALREADY_SCANNED",
  "PAIRING_OUT_OF_ORDER",
  "PAIRING_FORBIDDEN",
  "PAIRING_ID_TAKEN",
  "COMPUTER_LIMIT",
  "SIGN_REQUEST_NOT_FOUND",
  "SIGN_REQUEST_EXPIRED",
  "SIGN_REQUEST_CLOSED",
  "SIGN_REQUEST_FORBIDDEN",
  "SIGN_REQUEST_LIMIT",
  "RENEWAL_INVALID",
] as const;

export type UserApiServerCode = (typeof USER_API_SERVER_CODES)[number];

const SERVER_CODE_SET: ReadonlySet<string> = new Set(USER_API_SERVER_CODES);

/** 只放行 allowlist 内的业务码；其余（含空串 / 超长 / 控制字符）一律 `undefined`。 */
export function allowlistedUserApiServerCode(value: unknown): UserApiServerCode | undefined {
  return typeof value === "string" && SERVER_CODE_SET.has(value)
    ? (value as UserApiServerCode)
    : undefined;
}

export class UserApiError extends Error {
  readonly kind: UserApiErrorKind;
  /** HTTP 状态码（传输层失败时 undefined）。 */
  readonly status: number | undefined;
  /** allowlist 内的业务码（如 `USERNAME_COOLDOWN`），否则 undefined。 */
  readonly serverCode: UserApiServerCode | undefined;
  /** 服务端给出的可重试时间（仅接受可解析的 ISO 8601）。 */
  readonly retryAt: string | undefined;
  /** `Retry-After` 的 delta 秒（仅接受 0..86400 的整数；与 `retryAt` 二选一）。 */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    kind: UserApiErrorKind,
    options?: {
      readonly status?: number;
      readonly serverCode?: UserApiServerCode;
      readonly retryAt?: string;
      readonly retryAfterSeconds?: number;
    },
  ) {
    super(kind);
    this.name = "UserApiError";
    this.kind = kind;
    this.status = options?.status;
    this.serverCode = options?.serverCode;
    this.retryAt = options?.retryAt;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

/**
 * 会话明确失效：唯一允许清本地会话的 API 结果（含刷新时的 `SESSION_EXPIRED`，与 `SESSION_COMPROMISED`：重用判被盗、会话已结束）。
 * 401 带的是挑战 / 签名类业务码（`CHALLENGE_INVALID` /
 * `INVALID_SIGNATURE`，扫码配对兑换挑战时会出现）时说的是那份挑战，不是会话本身，不清。
 */
export function isUnauthorizedUserApiError(error: unknown): boolean {
  return (
    error instanceof UserApiError &&
    error.kind === "unauthorized" &&
    (error.serverCode === undefined ||
      error.serverCode === "SESSION_INVALID" ||
      error.serverCode === "SESSION_EXPIRED" ||
      error.serverCode === "SESSION_COMPROMISED")
  );
}

/** 任意错误收敛成 UI 可用的分档；非 `UserApiError` 一律 `unknown`。 */
export function userApiErrorKindOf(error: unknown): UserApiErrorKind {
  return error instanceof UserApiError ? error.kind : "unknown";
}
