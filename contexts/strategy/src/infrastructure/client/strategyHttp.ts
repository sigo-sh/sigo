// strategy Worker 的 HTTP 收发（SIGLA-1978 → 契约门 SIG-228）：把 ky 包成 contract-kit 的 `ContractHttp`——带 Bearer、把错误体映射成
// `StrategyApiError`。端点路径、入参编码与响应解析全由 `@sigla/strategy/contract` 的描述符派生（`createContractClient`）。
// 非 HL HTTP 走 ky（ADR-0011），不自动重试：写操作不能被静默补发，读的重试交给 React Query。
import ky from "ky";

import type { AnyEndpoint } from "@sigla/contract-kit";
import {
  createContractClient,
  type ContractClient,
  type ContractHttp,
} from "@sigla/contract-kit/client";

import type { ScriptIssue } from "../../domain/signal/scriptError";
import type { StructuredStrategyIssue } from "../../domain/structured/definition";
import {
  MALFORMED_RESPONSE,
  NETWORK_ERROR,
  SESSION_INVALID,
  StrategyApiError,
  type ScriptFailure,
} from "./strategyApiError";

const TIMEOUT_MS = 15_000;
/** 同步跑完才回的写操作：回测、启动 / 恢复 / 换版本（都在沙箱里跑完整段历史）。 */
const LONG_TIMEOUT_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function retryAfterOf(response: Response): number | null {
  const seconds = Number(response.headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** 归档落后（SIG-220）：模拟启动在错误体顶层带 `archiveStale`，开实盘在拒绝原因 `reasons[]` 里带。 */
function archiveStaleOf(body: Record<string, unknown>): boolean {
  if (body["archiveStale"] === true) return true;
  const reasons = body["reasons"];
  return (
    Array.isArray(reasons) &&
    reasons.some((reason) => isRecord(reason) && reason["archiveStale"] === true)
  );
}

/** 服务端错误体 `{ error, detail?, issues?, failure? }` → 错误；401 一律当会话无效。 */
function errorOf(response: Response, body: unknown): StrategyApiError {
  const status = response.status;
  if (!isRecord(body) || typeof body["error"] !== "string") {
    return new StrategyApiError({
      code: status === 401 ? SESSION_INVALID : MALFORMED_RESPONSE,
      status,
    });
  }
  return new StrategyApiError({
    code: status === 401 ? SESSION_INVALID : body["error"],
    status,
    detail: typeof body["detail"] === "string" ? body["detail"] : null,
    ...(Array.isArray(body["issues"]) &&
      (body["error"] === "INVALID_DEFINITION"
        ? { definitionIssues: body["issues"] as StructuredStrategyIssue[] }
        : { issues: body["issues"] as ScriptIssue[] })),
    failure: isRecord(body["failure"]) ? (body["failure"] as unknown as ScriptFailure) : null,
    retryAfterSeconds: retryAfterOf(response),
    archiveStale: archiveStaleOf(body),
  });
}

function strategyHttp(accessToken: string, timeout: number): ContractHttp {
  return (url, init) => {
    const response = (async () => {
      let result: Response;
      try {
        result = await ky(url, {
          method: init.method,
          headers: { authorization: `Bearer ${accessToken}`, ...init.headers },
          ...(init.json === undefined ? {} : { json: init.json }),
          // 查询串交字符串：ky 会把 URLSearchParams 实例再包一层 `new URLSearchParams(…)`，React Native 的精简实现不认另一个
          // 实例，参数整个丢掉（SIGLA-1884 验收时可回测区间恒 400）
          ...(init.searchParams === undefined
            ? {}
            : { searchParams: new URLSearchParams(init.searchParams).toString() }),
          ...(init.signal === undefined ? {} : { signal: init.signal }),
          timeout,
          retry: 0,
          throwHttpErrors: false,
        });
      } catch {
        throw new StrategyApiError({ code: NETWORK_ERROR });
      }
      if (!result.ok) throw errorOf(result, await result.json().catch(() => undefined));
      return result;
    })();
    // 同一个 promise 既是「响应到达」也挂着 `json()`：contract-kit 对 204 只等它，其余走 `json()` 再按 schema 解析。
    return Object.assign(response, {
      json: () =>
        response.then((result) =>
          result.json().catch(() => {
            throw new StrategyApiError({ code: MALFORMED_RESPONSE });
          }),
        ),
    });
  };
}

/** 一组端点的两种客户端：普通读写 15 秒超时，同步跑沙箱的写（`long`）60 秒。 */
export interface StrategyClients<C extends Readonly<Record<string, AnyEndpoint>>> {
  readonly call: ContractClient<C>;
  readonly long: ContractClient<C>;
}

export function createStrategyClients<C extends Readonly<Record<string, AnyEndpoint>>>(
  origin: string,
  accessToken: string,
  endpoints: C,
): StrategyClients<C> {
  const baseUrl = origin.replace(/\/$/, "");
  return {
    call: createContractClient(strategyHttp(accessToken, TIMEOUT_MS), endpoints, { baseUrl }),
    long: createContractClient(strategyHttp(accessToken, LONG_TIMEOUT_MS), endpoints, { baseUrl }),
  };
}
