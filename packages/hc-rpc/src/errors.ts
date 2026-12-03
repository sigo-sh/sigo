/** 连上的 core 与预期身份不一致：调用方应结束当前订阅，等目录给出新 core 后重新开始（SIGO-195 review C5）。 */
export class CoreIdentityChangedError extends Error {
  override name: string = "CoreIdentityChangedError";
  readonly stage: CoreSessionErrorStage = "identity";
  readonly code: CoreSessionErrorCode = "identity_changed";
  readonly expectedCoreId: string | undefined;
  readonly actualCoreId: string | undefined;

  constructor(options?: { expectedCoreId?: string; actualCoreId?: string }) {
    super("Core identity changed.");
    this.expectedCoreId = options?.expectedCoreId;
    this.actualCoreId = options?.actualCoreId;
  }
}

/** 终端不存在、已结束或暂时不能输入（Kept 终端等待替代 shell）时，输入调用以它失败。 */
export class CoreInputUnavailable extends Error {
  override name: string = "CoreInputUnavailable";
}

/** core 明确返回的 JSON-RPC 业务错误（如 `not_found`、`conflict`、`unavailable`）。 */
export class CoreRpcError extends Error {
  override name: string = "CoreRpcError";
  readonly kind: unknown;
  readonly rpcCode: number | undefined;
  readonly method: string | undefined;

  constructor(
    kind: unknown,
    options?: {
      rpcCode?: number;
      method?: string;
      message?: string;
    },
  ) {
    super(options?.message || "Core rejected an RPC request.");
    this.kind = kind;
    this.rpcCode = options?.rpcCode;
    this.method = options?.method;
  }
}

/** 会话错误发生的阶段：便于区分建连、握手、单次 RPC、心跳探测、连接流关闭与身份变化。 */
export type CoreSessionErrorStage =
  | "connect"
  | "handshake"
  | "rpc"
  | "heartbeat"
  | "stream"
  | "identity";

/** 稳定的会话错误码。 */
export type CoreSessionErrorCode =
  | "connect_failed"
  | "handshake_failed"
  | "timeout"
  | "aborted"
  | "closed"
  | "protocol_error"
  | "identity_changed"
  | "backpressure";

export interface CoreSessionErrorOptions {
  method?: string;
  outcomeUnknown?: boolean;
  durationMs?: number;
  message?: string;
  cause?: unknown;
}

/**
 * 长期 framed RPC 会话的类型化错误。
 * 调用方可按 `stage` 与 `code` 区分单次 RPC 超时（会话仍活）与连接关闭/建连失败（需要重连）。
 */
export class CoreSessionError extends Error {
  override name: string = "CoreSessionError";
  readonly stage: CoreSessionErrorStage;
  readonly code: CoreSessionErrorCode;
  readonly method: string | undefined;
  /** 写操作发出后因连接关闭等原因丢失回执时为 true，调用方不得自动重放。 */
  readonly outcomeUnknown: boolean;
  readonly durationMs: number | undefined;

  constructor(
    stage: CoreSessionErrorStage,
    code: CoreSessionErrorCode,
    options?: CoreSessionErrorOptions,
  ) {
    const fallback = options?.method
      ? `Core ${stage} failed (${code}) during ${options.method}.`
      : `Core ${stage} failed (${code}).`;
    super(
      options?.message || fallback,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.stage = stage;
    this.code = code;
    this.method = options?.method;
    this.outcomeUnknown = options?.outcomeUnknown ?? false;
    this.durationMs = options?.durationMs;
  }
}

/** 是否为单次 RPC 超时（不等同于整个 core 会话失联）。 */
export function isCoreRpcTimeout(error: unknown): error is CoreSessionError {
  return error instanceof CoreSessionError && error.stage === "rpc" && error.code === "timeout";
}

/** 写操作已发出但回执丢失（超时、连接关闭或发送后取消）：调用方严禁自动重放。 */
export function isWriteOutcomeUnknown(error: unknown): error is CoreSessionError {
  return error instanceof CoreSessionError && error.outcomeUnknown;
}

/** core 回的东西不合协议（帧不完整、回复缺字段、握手不认识）：对调用方而言这台 core 此刻不可用。 */
export class CoreProtocolError extends Error {
  override name = "CoreProtocolError";
}

/**
 * 这个异常是不是「core 此刻不可用」：协议错误、core 拒绝、会话错误（建连、握手、超时、关闭）、身份变了、
 * 终端不能输入、连接层系统错误（ECONNREFUSED、ENOENT、EPIPE…）、中止或超时。
 * 其余（TypeError 等）是调用方自己的缺陷，应继续抛出。
 */
export function isCoreFailure(error: unknown): boolean {
  if (
    error instanceof CoreProtocolError ||
    error instanceof CoreRpcError ||
    error instanceof CoreSessionError ||
    error instanceof CoreIdentityChangedError ||
    error instanceof CoreInputUnavailable
  )
    return true;
  if (!(error instanceof Error)) return false;
  if (error.name === "AbortError" || error.name === "TimeoutError") return true;
  return "code" in error && typeof error.code === "string" && error.code.startsWith("E");
}
