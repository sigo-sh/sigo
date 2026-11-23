import type { z } from "zod";

import { ContractDefinitionError, isStrictObject, objectShapeKeys } from "./schema";
import type { DeepReadonly } from "./types";

/**
 * 端点描述符（ADR-0319 §1 §2）：客户端 HTTP 端点的线上形状，调用方（两壳 / 其它 Worker）与实现方（Worker 路由）共用一份。
 *
 * 入参只有一个 `request` 对象 schema：路径参数（`path` 里的 `:name`）按名取自它，其余字段在 GET / DELETE 上走查询串、在
 * POST / PUT / PATCH 上走 JSON 体。客户端输入严格（根必须 `z.strictObject`，挡注入与拼写错，§4）；响应宽进（不许 strict，
 * 调用方剥掉不认识的字段）。查询串的值到服务端都是字符串，非字符串字段用 `z.coerce.*`。
 * 鉴权头、客户端版本头是传输关注点，不进描述符。
 */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type SuccessStatus = 200 | 201 | 202 | 204;

/** 一份样例：请求取调用方要发的形（`z.input`），响应取服务端发出的线上形（`z.input`）。兼容测试拿它跨版本互解（§5）。 */
export interface EndpointExample<Req extends z.ZodType, Res extends z.ZodType> {
  readonly name: string;
  readonly request: z.input<Req>;
  readonly response: z.input<Res>;
}

type Examples<T> = readonly [T, ...T[]];

export interface EndpointSpec<
  M extends HttpMethod,
  P extends string,
  Req extends z.ZodObject,
  Res extends z.ZodType,
  E extends string,
> {
  readonly method: M;
  /** 完整线上路径（含 `/api/<ctx>/v1` 前缀），路径参数写 `:name`。 */
  readonly path: P;
  readonly request: Req;
  readonly response: Res;
  /** 成功状态码，缺省 200。204 = 无响应体（`response` 写 `z.undefined()`）。 */
  readonly status?: SuccessStatus;
  /** 该端点会回的业务错误码（错误体恒 `{ error: <code> }`）；通用的 401 / 429 / 503 / 500 不必列。 */
  readonly errors: readonly E[];
  readonly examples: Examples<EndpointExample<Req, Res>>;
}

export interface EndpointDescriptor<
  M extends HttpMethod = HttpMethod,
  P extends string = string,
  Req extends z.ZodObject = z.ZodObject,
  Res extends z.ZodType = z.ZodType,
  E extends string = string,
> extends Omit<EndpointSpec<M, P, Req, Res, E>, "status"> {
  readonly kind: "endpoint";
  readonly status: SuccessStatus;
  /** `path` 里的参数名，按出现顺序。 */
  readonly pathParams: readonly string[];
}

/** 不关心具体 schema 的端点描述符（集合、适配器的形参）。 */
export interface AnyEndpoint {
  readonly kind: "endpoint";
  readonly method: HttpMethod;
  readonly path: string;
  readonly request: z.ZodObject;
  readonly response: z.ZodType;
  readonly status: SuccessStatus;
  readonly errors: readonly string[];
  readonly examples: readonly {
    readonly name: string;
    readonly request: unknown;
    readonly response: unknown;
  }[];
  readonly pathParams: readonly string[];
}

/** 调用方传的入参。 */
export type EndpointInput<D extends AnyEndpoint> = z.input<D["request"]>;
/** 服务端 handler 拿到的入参（解析后）。 */
export type EndpointParsedInput<D extends AnyEndpoint> = z.output<D["request"]>;
/** 服务端 handler 回的响应体（线上形；深只读，领域的 readonly 类型直接可回）。 */
export type EndpointResponseBody<D extends AnyEndpoint> = DeepReadonly<z.input<D["response"]>>;
/** 调用方拿到的响应（宽松解析后）。 */
export type EndpointResult<D extends AnyEndpoint> = z.output<D["response"]>;

const PATH_PARAM = /:([A-Za-z][A-Za-z0-9_]*)/g;

export function endpointId(descriptor: Pick<AnyEndpoint, "method" | "path">): string {
  return `${descriptor.method} ${descriptor.path}`;
}

export function defineEndpoint<
  const M extends HttpMethod,
  const P extends string,
  Req extends z.ZodObject,
  Res extends z.ZodType,
  const E extends string = never,
>(spec: EndpointSpec<M, P, Req, Res, E>): EndpointDescriptor<M, P, Req, Res, E> {
  const id = endpointId(spec);
  if (!spec.path.startsWith("/")) throw new ContractDefinitionError(`${id}：path 必须以 / 开头`);
  if (!isStrictObject(spec.request))
    throw new ContractDefinitionError(
      `${id}：request 是客户端输入，根必须是 z.strictObject（ADR-0319 §4）`,
    );
  if (spec.examples.length === 0) throw new ContractDefinitionError(`${id}：至少一份 examples`);
  const pathParams = [...spec.path.matchAll(PATH_PARAM)].map((match) => match[1]!);
  const fields = objectShapeKeys(spec.request) ?? [];
  for (const param of pathParams)
    if (!fields.includes(param))
      throw new ContractDefinitionError(`${id}：路径参数 :${param} 不在 request 字段里`);
  if (new Set(spec.errors).size !== spec.errors.length)
    throw new ContractDefinitionError(`${id}：errors 有重复`);
  return Object.freeze({ ...spec, kind: "endpoint", status: spec.status ?? 200, pathParams });
}

/** 有请求体的方法（其余字段进 JSON 体）；GET / DELETE 的其余字段进查询串。 */
export function carriesBody(method: HttpMethod): boolean {
  return method === "POST" || method === "PUT" || method === "PATCH";
}
