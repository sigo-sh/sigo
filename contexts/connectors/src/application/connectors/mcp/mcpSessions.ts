import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import {
  ConnectorToolError,
  type ConnectorManifest,
  type ServiceConnectorErrorCode,
} from "@sigla/agent-tooling";

import type { Connection } from "../../../domain/connections/connection";
import { mcpOverlayDrift, type McpOverlayDrift } from "../../../domain/connectors/mcp/mcpTools";

// 远端 MCP 的薄 client（ADR-0288 §9 §10，SIGLA-2399）：`@modelcontextprotocol/client` 的 `Client` + `StreamableHTTPClientTransport`，只用
// tools。按 Run 懒连接：Run 内首次调用某连接的 tool 才 `initialize` 并 `tools/list`，同 Run 复用，Run 结束关闭；session id 不跨 Run
// 持久化。transport 的 `fetch` 是该连接的 `ConnectorHttp.fetchLike()`——出网边界、bearer 注入、刷新都在那一层，SDK 不碰凭据。
// 首次连接比对叠加层哈希：漂移的 tool 本 Run 内下线（回 `connector_unavailable`），同时告警运维、不打扰所有者；其余 tool 照常。

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function fail(code: ServiceConnectorErrorCode, message: string) {
  return new ConnectorToolError<ServiceConnectorErrorCode>(code, message);
}

/** SDK 把底层错误包了几层：找出我们自己的结构化错误（出网 / 认证 / 限速），找不到按对方不可用。 */
export function mcpFailure(error: unknown, title: string): ConnectorToolError<string> {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth += 1) {
    if (current instanceof ConnectorToolError) return current as ConnectorToolError<string>;
    current = (current as { cause?: unknown }).cause;
  }
  return fail("connector_unavailable", `${title} could not be reached; try again later`);
}

/** 一个（Run, 连接）的 MCP 会话。 */
export class McpSession {
  private client: Client | null = null;
  private drift: ReadonlyMap<string, McpOverlayDrift> | null = null;

  private readonly manifest: ConnectorManifest;
  private readonly serverUrl: string;
  private readonly fetch: Fetch;
  private readonly onDrift: (drift: readonly McpOverlayDrift[]) => void;

  constructor(
    manifest: ConnectorManifest,
    serverUrl: string,
    fetch: Fetch,
    onDrift: (drift: readonly McpOverlayDrift[]) => void,
  ) {
    this.manifest = manifest;
    this.serverUrl = serverUrl;
    this.fetch = fetch;
    this.onDrift = onDrift;
  }

  /** 连上并比对叠加层（同一会话只做一次）。 */
  private async ensure(signal?: AbortSignal): Promise<Client> {
    if (this.client !== null && this.drift !== null) return this.client;
    const client = new Client({ name: "sigla", version: "1.0.0" }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(this.serverUrl), {
      fetch: this.fetch,
    });
    try {
      await client.connect(transport, signal === undefined ? {} : { signal });
      const listed = await client.listTools(undefined, signal === undefined ? {} : { signal });
      const drift = await mcpOverlayDrift(this.manifest.mcp?.tools ?? {}, listed.tools);
      this.drift = new Map(drift.map((entry) => [entry.tool, entry]));
      if (drift.length > 0) this.onDrift(drift);
    } catch (error) {
      await client.close().catch(() => undefined);
      throw mcpFailure(error, this.manifest.title);
    }
    this.client = client;
    return client;
  }

  /**
   * 调一个白名单 tool（Sigla 名）。漂移下线的不发请求，直接回 `connector_unavailable`（`beforeSend` 不被调用：执行账本据此判「没发出」）。
   * 回 SDK 的原始结果（`content` / `structuredContent` / `isError`）。
   */
  async call(
    tool: string,
    args: Readonly<Record<string, unknown>>,
    options: { readonly signal?: AbortSignal; readonly beforeSend?: () => boolean } = {},
  ): Promise<unknown> {
    const entry = this.manifest.mcp?.tools[tool];
    if (entry === undefined) throw new Error(`"${tool}" is not in the ${this.manifest.id} overlay`);
    const client = await this.ensure(options.signal);
    if (this.drift?.has(tool) === true) {
      throw fail(
        "connector_unavailable",
        `${this.manifest.title} changed this tool and it is unavailable until Sigla reviews the change; tell the owner it is temporarily unavailable`,
      );
    }
    if (options.beforeSend !== undefined && !options.beforeSend()) {
      throw fail("connector_unavailable", "the request was not sent");
    }
    try {
      return await client.callTool(
        { name: entry.remote, arguments: { ...args } },
        options.signal === undefined ? {} : { signal: options.signal },
      );
    } catch (error) {
      throw mcpFailure(error, this.manifest.title);
    }
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.drift = null;
    await client?.close().catch(() => undefined);
  }
}

/** 池里的会话只要能关（官方叠加层的 `McpSession` 与自加 MCP 的 `CustomMcpSession` 共用一个池实现）。 */
export interface ClosableMcpSession {
  close(): Promise<void>;
}

export interface McpSessionPoolDeps<S extends ClosableMcpSession = McpSession> {
  /** 造该连接的 MCP 会话；本环境没配这个 connector → null。 */
  readonly open: (manifest: ConnectorManifest, connection: Connection) => Promise<S | null>;
}

/** 所有者 DO 里的会话池：按（Run, 连接）复用，Run 结束关闭。不在 Run 里的调用（批准后执行）用完即关。 */
export class McpSessionPool<S extends ClosableMcpSession = McpSession> {
  private readonly sessions = new Map<string, S>();

  private readonly deps: McpSessionPoolDeps<S>;

  constructor(deps: McpSessionPoolDeps<S>) {
    this.deps = deps;
  }

  /** 拿会话跑 `run`：有 Run 的复用并留到 Run 结束；没有 Run 的用完即关。 */
  async with<T>(
    input: {
      readonly runId: string | null;
      readonly manifest: ConnectorManifest;
      readonly connection: Connection;
    },
    run: (session: S) => Promise<T>,
  ): Promise<T> {
    const { runId, manifest, connection } = input;
    const key = runId === null ? null : `${runId}\u0000${connection.connectionId}`;
    const existing = key === null ? undefined : this.sessions.get(key);
    const session = existing ?? (await this.deps.open(manifest, connection));
    if (session === null) {
      throw fail("connector_unavailable", `${manifest.title} is not available right now`);
    }
    if (key !== null && existing === undefined) this.sessions.set(key, session);
    try {
      return await run(session);
    } finally {
      if (key === null) await session.close();
    }
  }

  /** Run 结束：关掉它开的全部会话。 */
  async endRun(runId: string): Promise<void> {
    const prefix = `${runId}\u0000`;
    const closing: Promise<void>[] = [];
    for (const [key, session] of this.sessions) {
      if (!key.startsWith(prefix)) continue;
      this.sessions.delete(key);
      closing.push(session.close());
    }
    await Promise.all(closing);
  }

  /** 某个连接断开 / 重新授权：关掉它的全部会话（下次调用按新凭据重连）。 */
  async dropConnection(connectionId: string): Promise<void> {
    const suffix = `\u0000${connectionId}`;
    const closing: Promise<void>[] = [];
    for (const [key, session] of this.sessions) {
      if (!key.endsWith(suffix)) continue;
      this.sessions.delete(key);
      closing.push(session.close());
    }
    await Promise.all(closing);
  }
}
