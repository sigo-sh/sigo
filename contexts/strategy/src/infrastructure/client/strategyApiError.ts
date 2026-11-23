import type { ScriptIssue, SourceLocation } from "../../domain/signal/scriptError";
import type { StructuredStrategyIssue } from "../../domain/structured/definition";

// strategy Worker 请求失败的统一形状（SIGLA-1978）。服务端错误体恒 `{ error, detail? }`（README「HTTP 面」），保存版本校验不过另带
// `issues`、预热时脚本出错另带 `failure`、回测配额用完带 `Retry-After`。`code` 原样取服务端的 `error`；客户端自己判出的四种失败
// 用下面四个码，和服务端的码不重名。

/** 没有可用的会话（未登录 / 会话恢复中）：不发请求。 */
export const UNAVAILABLE = "UNAVAILABLE";
/** 发起这次调用的会话已不是当前会话（切身份 / 重新登录 / 已退出）：不发请求、不清新会话。 */
export const SUPERSEDED = "SUPERSEDED";
/** 没拿到 HTTP 响应（断网 / 超时 / DNS）。 */
export const NETWORK_ERROR = "NETWORK_ERROR";
/** 响应不是约定的形状（版本错配或服务端异常）。 */
export const MALFORMED_RESPONSE = "MALFORMED_RESPONSE";
/** 会话无效：服务端回 401，或本机读不到这条会话的有效 token。 */
export const SESSION_INVALID = "SESSION_INVALID";

/** 预热时脚本出错的位置与原因（`POST /deployments`、恢复、换版本回 422 `SCRIPT_FAILED` 时带）。 */
export interface ScriptFailure {
  readonly code: string;
  readonly message: string;
  readonly barTime: number | null;
  readonly location: SourceLocation | null;
}

export class StrategyApiError extends Error {
  /** 服务端的 `error`（如 `BACKTEST_QUOTA_EXCEEDED`），或上面的客户端码。 */
  readonly code: string;
  /** HTTP 状态；没拿到响应为 null。 */
  readonly status: number | null;
  readonly detail: string | null;
  /** `INVALID_SCRIPT`：静态校验的全部问题（行列号从 1 起）。 */
  readonly issues: readonly ScriptIssue[];
  /** `INVALID_DEFINITION`：规则定义中的问题，含路径和规则 ID。 */
  readonly definitionIssues: readonly StructuredStrategyIssue[];
  /** `SCRIPT_FAILED`：预热时出错的位置与原因。 */
  readonly failure: ScriptFailure | null;
  /** 429 / 503 `ACCOUNT_READ_BUSY`：多少秒后可以再试（`Retry-After`）。 */
  readonly retryAfterSeconds: number | null;
  /** `NO_MARKET_DATA` / 开实盘 `no_market_data`：归档落后（SIG-220），不是没有这个币的行情。 */
  readonly archiveStale: boolean;

  constructor(input: {
    readonly code: string;
    readonly status?: number | null;
    readonly detail?: string | null;
    readonly issues?: readonly ScriptIssue[];
    readonly definitionIssues?: readonly StructuredStrategyIssue[];
    readonly failure?: ScriptFailure | null;
    readonly retryAfterSeconds?: number | null;
    readonly archiveStale?: boolean;
  }) {
    super(`strategy request failed: ${input.code}`);
    this.name = "StrategyApiError";
    this.code = input.code;
    this.status = input.status ?? null;
    this.detail = input.detail ?? null;
    this.issues = input.issues ?? [];
    this.definitionIssues = input.definitionIssues ?? [];
    this.failure = input.failure ?? null;
    this.retryAfterSeconds = input.retryAfterSeconds ?? null;
    this.archiveStale = input.archiveStale ?? false;
  }
}

export function isSessionInvalid(error: unknown): boolean {
  return error instanceof StrategyApiError && error.code === SESSION_INVALID;
}

/** 请求失败的错误码（服务端的 `error` 或上面的客户端码）；不是 strategy 请求的错误为 null。壳按它挑文案，不自己读错误对象。 */
export function strategyErrorCode(error: unknown): string | null {
  return error instanceof StrategyApiError ? error.code : null;
}

/** 保存版本时静态校验的全部问题（`INVALID_SCRIPT`）；别的错误为空数组。 */
export function strategyScriptIssues(error: unknown): readonly ScriptIssue[] {
  return error instanceof StrategyApiError ? error.issues : [];
}

export function strategyDefinitionIssues(error: unknown): readonly StructuredStrategyIssue[] {
  return error instanceof StrategyApiError ? error.definitionIssues : [];
}

/** 预热时脚本出错的位置与原因（`SCRIPT_FAILED`）；别的错误为 null。 */
export function strategyScriptFailure(error: unknown): ScriptFailure | null {
  return error instanceof StrategyApiError ? error.failure : null;
}
