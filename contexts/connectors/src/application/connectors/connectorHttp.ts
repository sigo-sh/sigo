import { ConnectorToolError, type ServiceConnectorErrorCode } from "@sigla/agent-tooling";

import { checkEgress, type EgressPolicy } from "../../domain/connectors/egressPolicy";

// `ConnectorHttp`（ADR-0288 §7 §8 / ADR-0289 §6，SIGLA-2391）：connector tool 出网的唯一一层。tool 代码拿到的是每个连接一个已认证的
// 句柄，凭据只在这里注入，tool 结果 / 错误文本里永远没有它：
// - 每一跳（含重定向）都过出网边界（`checkEgress`）；跨 host 的重定向一律拒，同 host 的只跟 GET、且不带凭据跟随；
// - 超时缺省 30 s、上限 60 s；响应体上限 5 MB（流式计数，超了即断）；
// - 每次发请求前取 token（到期前 5 分钟由凭据源主动刷新），收到 401 强刷一次重试一次，仍 401 即判失效（凭据源转 `needs_reauth`）；
// - 上游 5xx / 429 / 网络错误 → `connector_unavailable`，连接保持 `active`；本地令牌桶不够 → `connector_rate_limited`。
// 错误消息都是固定英文短句：不含 URL 查询串、上游原文与任何凭据。

export const CONNECTOR_TIMEOUT_DEFAULT_MS = 30_000;
export const CONNECTOR_TIMEOUT_MAX_MS = 60_000;
export const CONNECTOR_RESPONSE_MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export type ServiceConnectorError = ConnectorToolError<ServiceConnectorErrorCode>;

function fail(code: ServiceConnectorErrorCode, message: string): ServiceConnectorError {
  return new ConnectorToolError<ServiceConnectorErrorCode>(code, message);
}

/** 一枚可用的 access token 与它所属的凭据代际（401 后强刷时据此判断别人是不是已经刷过了）。 */
export interface AccessGrant {
  readonly token: string;
  readonly generation: number;
}

/** 连接的凭据源（`ConnectionCredentialStore` 给出）：句柄只经它拿 token。 */
export interface ConnectorCredentials {
  /** 当前可用的 token：到期前 5 分钟内先刷新。连接不可用 → 抛 `connection_unavailable`。 */
  current(): Promise<AccessGrant>;
  /** 上游拒了 `rejected`（401）：强制刷新一次（别人已经刷过就直接用新的）。 */
  refreshAfter(rejected: AccessGrant): Promise<AccessGrant>;
  /** 强刷后仍 401：判失效，连接转 `needs_reauth`。 */
  revoked(): void;
}

/** 按（所有者, connector）的令牌桶（ADR-0288 §8）：DO 内存里一个 connector 一只。 */
export interface RateLimiter {
  /** 一次取 `count`（缺省 1）个：不够就一个都不取、回 false。 */
  take(count?: number): boolean;
}

/** 预扣下来的额度：先用完它，再回落到原桶。 */
class PrepaidLimiter implements RateLimiter {
  private remaining: number;
  private readonly fallback: RateLimiter;

  constructor(remaining: number, fallback: RateLimiter) {
    this.remaining = remaining;
    this.fallback = fallback;
  }

  take(count = 1): boolean {
    if (this.remaining >= count) {
      this.remaining -= count;
      return true;
    }
    return this.fallback.take(count);
  }
}

export class TokenBucket implements RateLimiter {
  private tokens: number;
  private updatedAt: number;
  private readonly burst: number;
  private readonly perMs: number;
  private readonly now: () => number;

  constructor(options: {
    readonly burst: number;
    readonly perMinute: number;
    readonly now: () => number;
  }) {
    this.burst = options.burst;
    this.perMs = options.perMinute / 60_000;
    this.now = options.now;
    this.tokens = options.burst;
    this.updatedAt = options.now();
  }

  take(count = 1): boolean {
    const now = this.now();
    this.tokens = Math.min(this.burst, this.tokens + (now - this.updatedAt) * this.perMs);
    this.updatedAt = now;
    if (this.tokens < count) return false;
    this.tokens -= count;
    return true;
  }
}

export interface ConnectorResponse {
  readonly status: number;
  /** JSON 体；空体或非 JSON → null。 */
  readonly json: unknown;
  /** 原文（非 JSON 的回包，如 Drive export 的 markdown；受 5 MB 上限）。 */
  readonly text: string;
}

export interface ConnectorRequest {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly url: string;
  /** JSON 体。 */
  readonly body?: unknown;
  /** 非 JSON 体（如 Drive multipart 上传）：与 `body` 二选一。 */
  readonly raw?: { readonly contentType: string; readonly text: string };
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface GuardedFetchOptions {
  readonly policy: EgressPolicy;
  readonly fetch: typeof fetch;
}

/**
 * 过出网边界的单次请求（含逐跳重定向校验与体积上限）。OAuth 换 token / 刷新也走这里（不带 bearer）。`authorization` 只给第一跳。
 */
export async function guardedFetch(
  options: GuardedFetchOptions,
  request: {
    readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal;
    /** `authorization` 之外也算凭据、重定向时剥掉的 header（小写）。 */
    readonly credentialHeaders?: readonly string[];
  },
): Promise<{ readonly status: number; readonly text: string; readonly headers: Headers }> {
  const timeoutMs = Math.min(
    request.timeoutMs ?? CONNECTOR_TIMEOUT_DEFAULT_MS,
    CONNECTOR_TIMEOUT_MAX_MS,
  );
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal =
    request.signal === undefined ? timeout : AbortSignal.any([timeout, request.signal]);
  let url = request.url;
  let headers: Record<string, string> = { ...request.headers };
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const verdict = checkEgress(url, options.policy);
    if (!verdict.ok)
      throw fail("connector_unavailable", "the request was blocked by the egress policy");
    let response: Response;
    try {
      response = await options.fetch(url, {
        method: request.method,
        headers,
        ...(request.body === undefined ? {} : { body: request.body }),
        redirect: "manual",
        signal,
      });
    } catch {
      throw fail(
        "connector_unavailable",
        timeout.aborted
          ? "the service did not respond in time"
          : "the service could not be reached",
      );
    }
    if (response.status >= 300 && response.status < 400 && response.headers.has("location")) {
      await response.body?.cancel();
      const next = new URL(response.headers.get("location") as string, url);
      if (request.method !== "GET" || next.host !== new URL(url).host) {
        throw fail("connector_unavailable", "the service redirected to another host");
      }
      url = next.toString();
      // 不带凭据跟随（ADR-0288 §8）。自加 MCP 的 key 可能在 `X-` header 里（ADR-0293 §2）：一并剥掉。
      const { authorization: _authorization, ...rest } = headers;
      headers = Object.fromEntries(
        Object.entries(rest).filter(
          ([name]) => !(request.credentialHeaders ?? []).includes(name.toLowerCase()),
        ),
      );
      continue;
    }
    return {
      status: response.status,
      text: await readCapped(response),
      headers: response.headers,
    };
  }
  throw fail("connector_unavailable", "the service redirected too many times");
}

async function readCapped(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > CONNECTOR_RESPONSE_MAX_BYTES) {
    await response.body?.cancel();
    throw fail("connector_unavailable", "the service response was too large");
  }
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > CONNECTOR_RESPONSE_MAX_BYTES) {
      await reader.cancel();
      throw fail("connector_unavailable", "the service response was too large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(out);
}

/** 一个连接的已认证句柄。 */
export class ConnectorHttp {
  private readonly options: GuardedFetchOptions & {
    readonly credentials: ConnectorCredentials;
    readonly rateLimiter: RateLimiter;
  };

  constructor(
    options: GuardedFetchOptions & {
      readonly credentials: ConnectorCredentials;
      readonly rateLimiter: RateLimiter;
    },
  ) {
    this.options = options;
  }

  /**
   * 并发扇出前一次预扣 `count` 个令牌，回一个先花预扣额度的句柄：不够 → 整次拒（`connector_rate_limited`）、一个不扣。逐个扣会让扇出
   * 半途被拒、前面的令牌白花，模型一重试把桶越抽越干。
   */
  reserve(count: number): ConnectorHttp {
    if (count <= 0) return this;
    if (!this.options.rateLimiter.take(count)) {
      throw fail("connector_rate_limited", "too many requests to this service; try again shortly");
    }
    return new ConnectorHttp({
      ...this.options,
      rateLimiter: new PrepaidLimiter(count, this.options.rateLimiter),
    });
  }

  /**
   * 发请求：2xx / 4xx（除 401 / 429）原样回给调用方按厂商语义映射；其余按上面的规则抛 {@link ConnectorToolError}。
   */
  async request(request: ConnectorRequest): Promise<ConnectorResponse> {
    if (!this.options.rateLimiter.take()) {
      throw fail("connector_rate_limited", "too many requests to this service; try again shortly");
    }
    let grant = await this.options.credentials.current();
    let response = await this.send(request, grant);
    if (response.status === 401) {
      grant = await this.options.credentials.refreshAfter(grant);
      response = await this.send(request, grant);
      if (response.status === 401) {
        this.options.credentials.revoked();
        throw fail(
          "connection_unavailable",
          "the connection's authorization was revoked; the owner must reconnect it on the Connections page",
        );
      }
    }
    if (response.status === 429 || response.status >= 500) {
      throw fail("connector_unavailable", "the service is unavailable right now; try again later");
    }
    return { status: response.status, json: parseJson(response.text), text: response.text };
  }

  /**
   * 给远端 MCP 的 SDK transport 用的 `fetch`（SIGLA-2399，ADR-0288 §8 / §10）：同一条出网边界、限速、bearer 注入与 401 强刷，回包读满
   *（受 5 MB 上限）后重建成 `Response`——Streamable HTTP 的 SSE 回包整段读完再交给 SDK 解析。只放行 POST / GET / DELETE。
   */
  fetchLike(): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
    return async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      if (method !== "POST" && method !== "GET" && method !== "DELETE") {
        throw fail("connector_unavailable", "the request method is not allowed");
      }
      if (!this.options.rateLimiter.take()) {
        throw fail(
          "connector_rate_limited",
          "too many requests to this service; try again shortly",
        );
      }
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        // 认证头只由这里注入：调用方带进来的一律丢弃
        if (key !== "authorization") headers[key] = value;
      });
      const body = typeof init?.body === "string" ? init.body : undefined;
      const send = (grant: AccessGrant) =>
        guardedFetch(this.options, {
          method,
          url,
          headers: { ...headers, authorization: `Bearer ${grant.token}` },
          ...(body === undefined ? {} : { body }),
          ...(init?.signal == null ? {} : { signal: init.signal }),
        });
      let grant = await this.options.credentials.current();
      let response = await send(grant);
      if (response.status === 401) {
        grant = await this.options.credentials.refreshAfter(grant);
        response = await send(grant);
        if (response.status === 401) {
          this.options.credentials.revoked();
          throw fail(
            "connection_unavailable",
            "the connection's authorization was revoked; the owner must reconnect it on the Connections page",
          );
        }
      }
      const kept = new Headers();
      for (const name of ["content-type", "mcp-session-id", "mcp-protocol-version"]) {
        const value = response.headers.get(name);
        if (value !== null) kept.set(name, value);
      }
      return new Response(response.status === 204 ? null : response.text, {
        status: response.status,
        headers: kept,
      });
    };
  }

  private send(request: ConnectorRequest, grant: AccessGrant) {
    return guardedFetch(this.options, {
      method: request.method,
      url: request.url,
      headers: {
        authorization: `Bearer ${grant.token}`,
        accept: "application/json",
        ...(request.raw !== undefined
          ? { "content-type": request.raw.contentType }
          : request.body === undefined
            ? {}
            : { "content-type": "application/json" }),
      },
      ...(request.raw !== undefined
        ? { body: request.raw.text }
        : request.body === undefined
          ? {}
          : { body: JSON.stringify(request.body) }),
      ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
  }
}

function parseJson(text: string): unknown {
  if (text === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
