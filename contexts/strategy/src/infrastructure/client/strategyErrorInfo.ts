/**
 * strategy 请求失败的判别（SIGLA-1978，经 `/shell`）：壳按错误码挑文案，不自己 `instanceof` 错误类。渲染期已在手的错误（查询的
 * `error`）与写操作 promise 回调里拿到的失败走同一个函数。
 */
import type { ScriptIssue } from "../../domain/signal/scriptError";
import type { StructuredStrategyIssue } from "../../domain/structured/definition";
import { StrategyApiError, type ScriptFailure } from "./strategyApiError";

export interface StrategyErrorInfo {
  /** 服务端的 `error`（如 `BACKTEST_QUOTA_EXCEEDED`）或客户端码；不是 strategy 请求的错误为 null。 */
  readonly code: string | null;
  /** `INVALID_SCRIPT`：保存版本时静态校验的全部问题；别的错误为空数组。 */
  readonly issues: readonly ScriptIssue[];
  /** `INVALID_DEFINITION`：规则定义的全部问题（保存结构化版本、更新到新版观察点）；别的错误为空数组。 */
  readonly definitionIssues: readonly StructuredStrategyIssue[];
  /** `SCRIPT_FAILED`：预热时脚本出错的位置与原因；别的错误为 null。 */
  readonly failure: ScriptFailure | null;
  /** 限流（回测配额 429、HL 账户读额度 503 `ACCOUNT_READ_BUSY`）：多少秒后可以再试；没给为 null。 */
  readonly retryAfterSeconds: number | null;
  /** 归档落后（SIG-220）：说「行情落后，稍后再试」，不说「没有行情」。 */
  readonly archiveStale: boolean;
}

const NOT_STRATEGY: StrategyErrorInfo = {
  code: null,
  issues: [],
  definitionIssues: [],
  failure: null,
  retryAfterSeconds: null,
  archiveStale: false,
};

export function readStrategyError(error: unknown): StrategyErrorInfo {
  return error instanceof StrategyApiError
    ? {
        code: error.code,
        issues: error.issues,
        definitionIssues: error.definitionIssues,
        failure: error.failure,
        retryAfterSeconds: error.retryAfterSeconds,
        archiveStale: error.archiveStale,
      }
    : NOT_STRATEGY;
}
