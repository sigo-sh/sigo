/**
 * 会话编排层的错误（SIGLA-1631）——只表达「这次操作发生了什么」，不带 token / 地址。
 *
 * 与 `UserApiError` 分工：那个描述传输 / 线格式，这个描述本地编排（版本失效、存储失败、
 * 身份错配）。UI 把两者收敛成同一组提示，但**清理决策不同**：只有 `identity-mismatch` 与
 * API 的 `unauthorized` 会清会话。
 */
export type UserSessionOperationErrorCode =
  /** 操作发起后身份 / 会话已经换过：结果必须整体丢弃，不能写入新身份。 */
  | "superseded"
  /** 当前没有可用会话。 */
  | "not-authenticated"
  /** 本机安全存储读写失败（不是「已退出」）。 */
  | "storage"
  /** 受限原生签名失败（不含用户主动取消；取消不自动重试、不提示）。 */
  | "signer"
  /** 用户在原生确认面上主动取消：不是故障，controller 不把它投影成错误提示。 */
  | "cancelled"
  /** 服务端返回的本人资料不属于本会话（userId / 钱包地址错配）。 */
  | "identity-mismatch";

export class UserSessionOperationError extends Error {
  readonly code: UserSessionOperationErrorCode;

  constructor(code: UserSessionOperationErrorCode) {
    super(code);
    this.name = "UserSessionOperationError";
    this.code = code;
  }
}

/** 壳可以静默丢弃被新身份取代的异步结果，不在 UI 解读错误内部字段。 */
export function isSupersededUserSessionError(error: unknown): boolean {
  return error instanceof UserSessionOperationError && error.code === "superseded";
}
