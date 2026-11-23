import {
  carriesBody,
  endpointId,
  type AnyEndpoint,
  type EndpointInput,
  type EndpointResult,
} from "./endpoint";
import { ContractResponseError, summarizeIssues } from "./errors";
import { assertShapes } from "./shapes";
import type { DeepReadonly } from "./types";

/**
 * 客户端派生（ADR-0319 §2）：由端点描述符得出调用函数与类型，两壳与 Worker 不再手写端点类型。
 * 响应按 response schema 宽松解析（未知字段剥掉），不合契约抛 `ContractResponseError`；HTTP 错误原样抛（ky 的 `HTTPError`），
 * 由调用方各自的错误归一处理。
 */

/** 调用方式只取 ky 实例的结构子集（ky 1 / ky 2 都满足），本包不依赖 ky。 */
export interface ContractHttp {
  (
    url: string,
    options: {
      readonly method: string;
      readonly json?: unknown;
      readonly searchParams?: Record<string, string>;
      readonly headers?: Record<string, string>;
      readonly signal?: AbortSignal;
    },
  ): PromiseLike<unknown> & { json(): Promise<unknown> };
}

export interface CallOptions {
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

/** 入参全可缺省（如无参 GET）时可以不传；深只读——调用方手里的领域值（`readonly` 数组 / 字段）直接可传。 */
type CallArgs<D extends AnyEndpoint> =
  Record<string, never> extends EndpointInput<D>
    ? [input?: DeepReadonly<EndpointInput<D>>, options?: CallOptions]
    : [input: DeepReadonly<EndpointInput<D>>, options?: CallOptions];

export type ContractClient<C extends Readonly<Record<string, AnyEndpoint>>> = {
  readonly [K in keyof C]: (...args: CallArgs<C[K]>) => Promise<EndpointResult<C[K]>>;
};

function queryValue(value: unknown, field: string, id: string): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint")
    return String(value);
  throw new TypeError(`${id}：查询参数 ${field} 只能是标量`);
}

function call(
  http: ContractHttp,
  baseUrl: string,
  endpoint: AnyEndpoint,
  input: Readonly<Record<string, unknown>>,
  options: CallOptions,
): Promise<unknown> {
  assertShapes(endpoint);
  const id = endpointId(endpoint);
  const rest: Record<string, unknown> = { ...input };
  const path = endpoint.path.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, (_, name: string) => {
    const value = rest[name];
    delete rest[name];
    return encodeURIComponent(queryValue(value, name, id));
  });
  const searchParams: Record<string, string> = {};
  if (!carriesBody(endpoint.method))
    for (const [field, value] of Object.entries(rest))
      if (value !== undefined && value !== null) searchParams[field] = queryValue(value, field, id);
  const response = http(`${baseUrl}${path}`, {
    method: endpoint.method,
    ...(carriesBody(endpoint.method) ? { json: rest } : {}),
    ...(Object.keys(searchParams).length > 0 ? { searchParams } : {}),
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (endpoint.status === 204) return Promise.resolve(response).then(() => undefined);
  return response.json().then((raw) => {
    const parsed = endpoint.response.safeParse(raw);
    if (!parsed.success) throw new ContractResponseError(id, summarizeIssues(parsed.error));
    return parsed.data;
  });
}

/** `baseUrl` = API origin（不带路径；描述符的 `path` 是完整线上路径）。 */
export function createContractClient<C extends Readonly<Record<string, AnyEndpoint>>>(
  http: ContractHttp,
  endpoints: C,
  options: { readonly baseUrl: string },
): ContractClient<C> {
  const client: Record<
    string,
    (input?: Record<string, unknown>, call?: CallOptions) => Promise<unknown>
  > = {};
  for (const [name, endpoint] of Object.entries(endpoints))
    client[name] = (input = {}, callOptions = {}) =>
      call(http, options.baseUrl, endpoint, input, callOptions);
  return client as unknown as ContractClient<C>;
}
