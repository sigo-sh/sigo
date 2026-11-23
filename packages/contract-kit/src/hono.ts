import type { Context, Env, Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  carriesBody,
  endpointId,
  type AnyEndpoint,
  type EndpointParsedInput,
  type EndpointResponseBody,
} from "./endpoint";
import { ContractResponseError, summarizeIssues } from "./errors";
import { assertShapes } from "./shapes";

/**
 * Hono 侧挂载（ADR-0319 §2）：从描述符注册路由，按 request schema 严格解析入参，handler 回的响应体按 response schema 出口
 * 自检（剥掉契约外字段，不合契约 = 服务端 bug → `ContractResponseError` 走 500）。
 *
 * 错误形状沿用各 Worker 的 `{ error: <code> }`：方法不符 405 `METHOD_NOT_ALLOWED`（带 `Allow`）、非 JSON 体 415
 * `UNSUPPORTED_MEDIA_TYPE`、入参不合契约 400 `VALIDATION_ERROR`——都抛 `HTTPException`，由挂载处的 `onError` 落成响应体。
 * 405 门按路径登记：同一路径挂多个方法的描述符时共用一道门（先于各方法的 handler 注册，路径命中、方法不符才拦）。
 * 次序恒为：方法门 → `before`（鉴权）→ 读体 / 解析入参 → handler → 响应出口自检。
 */

export type EndpointHandler<D extends AnyEndpoint, E extends Env> = (
  input: EndpointParsedInput<D>,
  c: Context<E>,
) => Promise<EndpointResponseBody<D>> | EndpointResponseBody<D>;

export interface MountOptions<E extends Env = Env> {
  /**
   * `app` 自身挂在哪个前缀下（`app.route(base, app)`）：描述符的 `path` 是完整线上路径，注册时去掉这段。缺省 = 根 app。
   */
  readonly base?: string;
  /**
   * 前置门（鉴权等）：在方法门之后、读请求体与解析入参之前跑，抛错即拒（由挂载处的 `onError` 落成响应体）。
   * 未认证的请求不该被读体、也不该拿到入参校验的细节——会话门放这里，不放 handler 里。
   */
  readonly before?: (c: Context<E>) => Promise<void> | void;
}

const gates = new WeakMap<object, Map<string, Set<string>>>();

function relativePath(path: string, base: string, id: string): string {
  if (base === "") return path;
  if (path !== base && !path.startsWith(`${base}/`))
    throw new Error(`${id}：路径不在挂载前缀 ${base} 下`);
  return path.slice(base.length) || "/";
}

function methodGate<E extends Env>(app: Hono<E>, path: string, method: string): void {
  let byPath = gates.get(app);
  if (byPath === undefined) gates.set(app, (byPath = new Map<string, Set<string>>()));
  let methods = byPath.get(path);
  if (methods === undefined) {
    const allowed = (methods = new Set<string>());
    byPath.set(path, allowed);
    app.all(path, async (c, next) => {
      if (allowed.has(c.req.method)) return next();
      c.header("Allow", [...allowed, "OPTIONS"].join(", "));
      throw new HTTPException(405, { message: "METHOD_NOT_ALLOWED" });
    });
  }
  methods.add(method);
}

async function readBody<E extends Env>(c: Context<E>): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  // 空体 = `{}`（无字段的 POST，如「续期」）；有体才要求 JSON。
  if (text === "") return {};
  if (c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    throw new HTTPException(415, { message: "UNSUPPORTED_MEDIA_TYPE" });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HTTPException(400, { message: "VALIDATION_ERROR" });
  }
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new HTTPException(400, { message: "VALIDATION_ERROR" });
  return value as Record<string, unknown>;
}

export function mountEndpoint<D extends AnyEndpoint, E extends Env>(
  app: Hono<E>,
  endpoint: D,
  handler: EndpointHandler<D, E>,
  options: MountOptions<E> = {},
): void {
  const id = endpointId(endpoint);
  const path = relativePath(endpoint.path, options.base ?? "", id);
  methodGate(app, path, endpoint.method);
  app.on(endpoint.method, path, async (c) => {
    assertShapes(endpoint);
    if (options.before !== undefined) await options.before(c);
    const fields = carriesBody(endpoint.method) ? await readBody(c) : c.req.query();
    // 路径参数最后合入：同名字段以路径为准（严格 schema 不会让请求体重复声明它）。
    const parsed = endpoint.request.safeParse({ ...fields, ...c.req.param() });
    if (!parsed.success)
      throw new HTTPException(400, { message: "VALIDATION_ERROR", cause: parsed.error });
    const body = await handler(parsed.data as EndpointParsedInput<D>, c);
    if (endpoint.status === 204) return c.body(null, 204);
    const checked = endpoint.response.safeParse(body);
    if (!checked.success) throw new ContractResponseError(id, summarizeIssues(checked.error));
    return c.json(checked.data as never, endpoint.status);
  });
}
