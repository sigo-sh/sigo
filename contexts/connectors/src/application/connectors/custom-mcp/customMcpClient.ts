import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import { ConnectorToolError, type ServiceConnectorErrorCode } from "@sigla/agent-tooling";

import {
  customMcpToolHash,
  type ListedMcpTool,
} from "../../../domain/connectors/custom-mcp/customMcpReview";
import type { EgressPolicy } from "../../../domain/connectors/egressPolicy";
import type { CustomMcpSecret } from "../connectionCredentialStore";
import { guardedFetch, type ConnectorCredentials, type RateLimiter } from "../connectorHttp";
import { mcpFailure } from "../mcp/mcpSessions";

// 自加 MCP 的薄 client（ADR-0293 §2 / §4，SIGLA-2405）：复用 `@modelcontextprotocol/client` 的 `Client` + Streamable HTTP，只用 tools。
// - transport 的 `fetch` 只出到注册时的 server host（`guardedFetch`：拒绝名单、跨 host 重定向拒、5 MB 上限、超时），key 只由这里注入；
// - `initialize` 返回的 `instructions` 一律丢弃（不读 `getInstructions()`、不落库、不进上下文）；
// - 漂移检测：会话里首次连上即 `tools/list`，与冻结哈希逐个比对；被调用的 tool 变了 / 不见了 → `mcp_tool_changed`（不发请求），其余照常；
//   有任何差异回调 `onDrift`（转待复核 + 推送所有者）。忽略 `tools/list_changed` 通知，只认这次比对。

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function fail(code: ServiceConnectorErrorCode, message: string) {
  return new ConnectorToolError<ServiceConnectorErrorCode>(code, message);
}

/** key 怎么发（ADR-0293 §2）：`Authorization: Bearer <key>` 或一个 `X-` header 原值。 */
function credentialHeaderOf(secret: CustomMcpSecret): { name: string; value: string } | null {
  if (secret.header === null || secret.key === null) return null;
  const name = secret.header.toLowerCase();
  return name === "authorization"
    ? { name, value: `Bearer ${secret.key}` }
    : { name, value: secret.key };
}

/**
 * 给 SDK transport 的 `fetch`：出网边界 + 限速 + key 注入（调用方带进来的同名 / authorization 头一律丢弃），回包读满（≤ 5 MB）后重建成
 * `Response`。只放行 POST / GET / DELETE。
 * - 静态 key：401 / 403 → `connection_unavailable`（key 失效，所有者删了重加）；
 * - OAuth（`bearer`，SIGLA-2406）：token 由凭据仓现给（到期前先刷新）；401 强刷一次重发，仍 401 → 判失效（连接转 `needs_reauth`，所有者
 *   重新授权）。
 */
export function customMcpFetch(options: {
  readonly host: string;
  readonly secret: CustomMcpSecret;
  readonly fetch: typeof fetch;
  readonly rateLimiter: RateLimiter;
  /** 仅本地开发：本机替身 server 的 origin。 */
  readonly devLoopbackOrigin?: string;
  /** `oauth2` 的 server：access token 的来源。 */
  readonly bearer?: ConnectorCredentials;
}): Fetch {
  const policy: EgressPolicy = {
    allowHosts: [options.host],
    ...(options.devLoopbackOrigin === undefined
      ? {}
      : { devLoopbackOrigin: options.devLoopbackOrigin }),
  };
  const credential = credentialHeaderOf(options.secret);
  return async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (method !== "POST" && method !== "GET" && method !== "DELETE") {
      throw fail("connector_unavailable", "the request method is not allowed");
    }
    if (!options.rateLimiter.take()) {
      throw fail("connector_rate_limited", "too many requests to this service; try again shortly");
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      if (key !== "authorization" && key !== credential?.name) headers[key] = value;
    });
    if (credential !== null) headers[credential.name] = credential.value;
    const body = typeof init?.body === "string" ? init.body : undefined;
    const send = (extra: Record<string, string>) => {
      const sensitive = [...(credential === null ? [] : [credential.name]), ...Object.keys(extra)];
      return guardedFetch(
        { policy, fetch: options.fetch },
        {
          method,
          url,
          headers: { ...headers, ...extra },
          ...(body === undefined ? {} : { body }),
          ...(init?.signal == null ? {} : { signal: init.signal }),
          ...(sensitive.length === 0 ? {} : { credentialHeaders: sensitive }),
        },
      );
    };
    let response: Awaited<ReturnType<typeof send>>;
    if (options.bearer === undefined) {
      response = await send({});
      if (response.status === 401 || response.status === 403) {
        throw fail(
          "connection_unavailable",
          "the MCP server rejected the saved credentials; the owner must remove the server and add it again with a valid key",
        );
      }
    } else {
      const bearer = options.bearer;
      const grant = await bearer.current();
      response = await send({ authorization: `Bearer ${grant.token}` });
      if (response.status === 401) {
        const renewed = await bearer.refreshAfter(grant);
        response = await send({ authorization: `Bearer ${renewed.token}` });
      }
      if (response.status === 401 || response.status === 403) {
        if (response.status === 401) bearer.revoked();
        throw fail(
          "connection_unavailable",
          "the MCP server rejected the authorization; the owner must reconnect this server on the Connections page",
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

async function connect(url: string, fetch: Fetch, signal?: AbortSignal): Promise<Client> {
  const client = new Client({ name: "sigla", version: "1.0.0" }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(url), { fetch });
  await client.connect(transport, signal === undefined ? {} : { signal });
  return client;
}

/** 全量 `tools/list`（跟分页，至多 10 页）。 */
async function listAll(client: Client, signal?: AbortSignal): Promise<ListedMcpTool[]> {
  const tools: ListedMcpTool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const listed = await client.listTools(
      cursor === undefined ? undefined : { cursor },
      signal === undefined ? {} : { signal },
    );
    for (const tool of listed.tools) {
      tools.push({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      });
    }
    cursor = listed.nextCursor;
    if (cursor === undefined) break;
  }
  return tools;
}

/** 添加 / 刷新时的探测：`initialize` + `tools/list`，用完即关。连不上 / 协议错 → 抛 {@link ConnectorToolError}。 */
export async function probeCustomMcp(
  url: string,
  fetch: Fetch,
  signal?: AbortSignal,
): Promise<ListedMcpTool[]> {
  let client: Client | null = null;
  try {
    client = await connect(url, fetch, signal);
    return await listAll(client, signal);
  } catch (error) {
    throw mcpFailure(error, "The MCP server");
  } finally {
    await client?.close().catch(() => undefined);
  }
}

/** 一个（Run, server）的会话：首次调用连上并比对冻结哈希。 */
export class CustomMcpSession {
  private client: Client | null = null;
  /** 原名 → 这次看到的哈希（不见了的不在）。 */
  private observed: ReadonlyMap<string, string> | null = null;

  private readonly url: string;
  private readonly fetch: Fetch;
  /** 冻结快照：原名 → 哈希。 */
  private readonly frozen: ReadonlyMap<string, string>;
  private readonly onDrift: (changed: readonly string[]) => void;

  constructor(input: {
    readonly url: string;
    readonly fetch: Fetch;
    readonly frozen: ReadonlyMap<string, string>;
    readonly onDrift: (changed: readonly string[]) => void;
  }) {
    this.url = input.url;
    this.fetch = input.fetch;
    this.frozen = input.frozen;
    this.onDrift = input.onDrift;
  }

  private async ensure(signal?: AbortSignal): Promise<Client> {
    if (this.client !== null && this.observed !== null) return this.client;
    let client: Client | null = null;
    try {
      client = await connect(this.url, this.fetch, signal);
      const listed = await listAll(client, signal);
      const observed = new Map<string, string>();
      for (const tool of listed) observed.set(tool.name, await customMcpToolHash(tool));
      this.observed = observed;
      const changed = [
        ...[...this.frozen]
          .filter(([name, hash]) => observed.get(name) !== hash)
          .map(([name]) => name),
        ...[...observed.keys()].filter((name) => !this.frozen.has(name)),
      ];
      if (changed.length > 0) this.onDrift(changed);
    } catch (error) {
      await client?.close().catch(() => undefined);
      throw mcpFailure(error, "The MCP server");
    }
    this.client = client;
    return client;
  }

  /**
   * 调一个冻结了的 tool（原名）。变了 / 不见了的不发请求，回 `mcp_tool_changed`（`beforeSend` 不被调用：执行账本据此判「没发出」）。
   */
  async call(
    remoteName: string,
    args: Readonly<Record<string, unknown>>,
    options: { readonly signal?: AbortSignal; readonly beforeSend?: () => boolean } = {},
  ): Promise<unknown> {
    const client = await this.ensure(options.signal);
    const expected = this.frozen.get(remoteName);
    if (expected === undefined || this.observed?.get(remoteName) !== expected) {
      throw fail(
        "mcp_tool_changed",
        "the MCP server changed this tool since the owner reviewed it; it is unavailable until the owner reviews the change on the Connections page",
      );
    }
    if (options.beforeSend !== undefined && !options.beforeSend()) {
      throw fail("connector_unavailable", "the request was not sent");
    }
    try {
      return await client.callTool(
        { name: remoteName, arguments: { ...args } },
        options.signal === undefined ? {} : { signal: options.signal },
      );
    } catch (error) {
      throw mcpFailure(error, "The MCP server");
    }
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.observed = null;
    await client?.close().catch(() => undefined);
  }
}
