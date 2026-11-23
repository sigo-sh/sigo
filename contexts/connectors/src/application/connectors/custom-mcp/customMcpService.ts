import { ConnectorToolError, type ConnectorManifest } from "@sigla/agent-tooling";

import type { Connection } from "../../../domain/connections/connection";
import {
  CONNECTION_DRAFT_TTL_MS,
  type AuthorizeConnectionView,
  type ConnectClient,
  type ConnectionDraftFailure,
} from "../../../domain/connections/connectionDraft";
import type { CustomMcpConfig } from "../../../domain/connectors/connectorConfig";
import {
  CUSTOM_MCP_HEADER_PATTERN,
  CUSTOM_MCP_KEY_MAX,
  CUSTOM_MCP_OAUTH_DRAFT_CONNECTOR,
  CUSTOM_MCP_SLUG_PATTERN,
  customMcpConnectorId,
  parseCustomMcpUrl,
  planLimitedServers,
  suggestCustomMcpSlug,
} from "../../../domain/connectors/custom-mcp/customMcp";
import { customMcpManifest } from "../../../domain/connectors/custom-mcp/customMcpManifest";
import type {
  CustomMcpFailure,
  CustomMcpOverlayRequest,
  CustomMcpProbeRequest,
  CustomMcpProbeView,
  CustomMcpRefreezeRequest,
  CustomMcpRefreshView,
  CustomMcpSaveRequest,
  CustomMcpServerView,
  CustomMcpToolSettings,
  CustomMcpToolView,
} from "../../../domain/connectors/custom-mcp/customMcpProtocol";
import {
  customMcpSnapshotHash,
  mergeToolSetting,
  resolveToolSettings,
  reviewMcpTools,
  validOwnerNote,
  type CustomMcpToolSetting,
  type ListedMcpTool,
  type ReviewedMcpTool,
} from "../../../domain/connectors/custom-mcp/customMcpReview";
import type { McpClientRegistrations } from "../../../infrastructure/connectors/mcp/mcpOAuth";
import {
  hashOAuthNonce,
  newOAuthNonce,
  newPkcePair,
  sealConnectOAuthState,
  type ConnectOAuthState,
} from "../../../infrastructure/crypto/connectOAuthState";
import type { ConnectorsDb } from "../../../infrastructure/sqlite/connectorsDatabase";
import type { HeldConnection } from "../../../infrastructure/sqlite/repositories/connections/ConnectionDraftRepository";
import type {
  StoredMcpServer,
  StoredMcpTool,
} from "../../../infrastructure/sqlite/repositories/connections/CustomMcpRepository";
import type {
  CompleteAuthorizationResult,
  OAuthProviderAdapter,
} from "../../connections/connectionAuthorization";
import type { ConnectionCredentialStore, CustomMcpSecret } from "../connectionCredentialStore";
import type { ConnectorCredentials, RateLimiter } from "../connectorHttp";
import { customMcpFetch, CustomMcpSession, probeCustomMcp } from "./customMcpClient";
import { customMcpOAuthProvider, resolveCustomMcpIssuer } from "./customMcpOAuth";

// 所有者自加 MCP 的用例（ADR-0293 §1–§4 / §9，ADR-0298 §5，SIGLA-2405）：只有所有者本人在「连接」页手动添加——模型没有任何添加 MCP 的
// tool。探测 → 复核 → 保存即冻结；改叠加层不重新冻结；刷新出 diff、确认后重新冻结；降档超额停用、升档自动恢复。

export type CustomMcpResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: CustomMcpFailure; readonly max?: number };

function failed(
  error: CustomMcpFailure,
  max?: number,
): { ok: false; error: CustomMcpFailure; max?: number } {
  return max === undefined ? { ok: false, error } : { ok: false, error, max };
}

export interface CustomMcpServiceDeps {
  readonly db: () => ConnectorsDb;
  readonly credentials: ConnectionCredentialStore;
  readonly config: () => Promise<CustomMcpConfig>;
  /** 本档的 server 上限（权益 `bot.custom_mcp_servers.max`，Infinity = 不限）。 */
  readonly maxServers: () => number;
  readonly fetch: typeof fetch;
  readonly rateLimiter: (connectorId: string) => Promise<RateLimiter>;
  /** 仅本地开发：本机替身 server 的 origin（部署环境恒 undefined）。 */
  readonly devLoopbackOrigin?: string;
  readonly audit: (
    stage: "connection_created" | "connection_reauthorized" | "mcp_server_reviewed",
    detail: Readonly<Record<string, unknown>>,
  ) => void;
  /** OAuth（SIGLA-2406）：加密 `state` 的钥匙、DCR / CIMD 的 client 身份、时钟。 */
  readonly stateKey: () => Promise<CryptoKey>;
  readonly registrations: McpClientRegistrations;
  readonly now: () => number;
}

/** OAuth 授权的发起失败（路由映射成 404 / 409 / 400）。 */
export type CustomMcpAuthorizeFailure = CustomMcpFailure | "connection_not_found";

/** 表单（或授权草稿）解出的连接目标：探测 / 保存共用。 */
interface ResolvedSecret {
  readonly secret: CustomMcpSecret;
  readonly origin: string;
  readonly host: string;
  /** 仅 `oauth2`：授权服务器 origin 与草稿暂存的东西（保存时原样落进连接）。 */
  readonly oauth: {
    readonly authOrigin: string;
    readonly draftId: string;
    readonly connectionId: string;
    /** 草稿暂存的密封凭据（OAuth 草稿恒有）。 */
    readonly held: {
      readonly sealed: NonNullable<HeldConnection["sealed"]>;
      readonly tokenExpiresAt: HeldConnection["tokenExpiresAt"];
    };
  } | null;
}

/** 一个自加 server 的运行时视图（注册表、执行入口用）。 */
export interface CustomMcpRuntime {
  readonly server: StoredMcpServer;
  readonly connection: Connection;
  readonly manifest: ConnectorManifest;
  readonly tools: readonly StoredMcpTool[];
  readonly planLimited: boolean;
}

function toolView(
  tool: ReviewedMcpTool & {
    readonly enabled: boolean;
    readonly level: CustomMcpToolSetting["level"];
  },
  change?: CustomMcpToolView["change"],
): CustomMcpToolView {
  return {
    remoteName: tool.remoteName,
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    readOnlyHint: tool.readOnlyHint,
    urlParams: tool.urlParams,
    moneyLocked: tool.moneyLocked,
    oversized: tool.oversized,
    enabled: tool.enabled,
    level: tool.level,
    ...(change === undefined ? {} : { change }),
  };
}

export class CustomMcpService {
  private readonly deps: CustomMcpServiceDeps;

  constructor(deps: CustomMcpServiceDeps) {
    this.deps = deps;
  }

  /** 未删除的自加 server（按添加先后）与它们的连接。 */
  private live(): { server: StoredMcpServer; connection: Connection }[] {
    const db = this.deps.db();
    const connections = new Map(db.connections.list().map((c) => [c.connectionId, c]));
    return db.customMcp.list().flatMap((server) => {
      const connection = connections.get(server.connectionId);
      return connection === undefined || connection.status === "disconnected"
        ? []
        : [{ server, connection }];
    });
  }

  /** 超出档位停用中的 server（ADR-0298 §5）：所有者选的保留优先，其余按添加先后。 */
  planLimited(): ReadonlySet<string> {
    return planLimitedServers(
      this.live().map(({ server }) => ({ connectionId: server.connectionId, keep: server.keep })),
      this.deps.maxServers(),
    );
  }

  quota(): { readonly used: number; readonly max: number | null } {
    const max = this.deps.maxServers();
    return { used: this.live().length, max: Number.isFinite(max) ? max : null };
  }

  /** 全部未删除 server 的运行时视图（注册表：只放启用了的 tool）。 */
  runtimes(): CustomMcpRuntime[] {
    const limited = this.planLimited();
    const db = this.deps.db();
    return this.live().map(({ server, connection }) => {
      const tools = db.customMcp.tools(server.connectionId);
      return {
        server,
        connection,
        tools,
        planLimited: limited.has(server.connectionId),
        manifest: customMcpManifest({
          slug: server.slug,
          origin: server.origin,
          host: server.host,
          auth: server.auth,
          ownerNote: server.ownerNote,
          tools: tools.filter((tool) => tool.enabled),
        }),
      };
    });
  }

  /** 全部 server（含已删除连接的只读副本）的合成清单：所有者 DO 的注册表用。 */
  allManifests(): ConnectorManifest[] {
    const db = this.deps.db();
    return db.customMcp.list().map((server) =>
      customMcpManifest({
        slug: server.slug,
        origin: server.origin,
        host: server.host,
        auth: server.auth,
        ownerNote: server.ownerNote,
        tools: db.customMcp.tools(server.connectionId).filter((tool) => tool.enabled),
      }),
    );
  }

  /** 按 connector id 找（含已删除的只读副本：历史卡片的标题）。 */
  manifestOf(connectorId: string): ConnectorManifest | undefined {
    const server = this.deps
      .db()
      .customMcp.list()
      .find((entry) => customMcpConnectorId(entry.slug) === connectorId);
    if (server === undefined) return undefined;
    return customMcpManifest({
      slug: server.slug,
      origin: server.origin,
      host: server.host,
      auth: server.auth,
      ownerNote: server.ownerNote,
      tools: this.deps
        .db()
        .customMcp.tools(server.connectionId)
        .filter((tool) => tool.enabled),
    });
  }

  private parseUrl(raw: string) {
    return parseCustomMcpUrl(
      raw,
      this.deps.devLoopbackOrigin === undefined
        ? {}
        : { devLoopbackOrigin: this.deps.devLoopbackOrigin },
    );
  }

  /**
   * 表单 → 规范化的密封内容（不合规 → 失败码）。`oauth2`：从授权草稿里取（完成码对得上、草稿是新加 server 的、URL 与发起授权时一致），
   * 探测用暂存的 access token。
   */
  private async secretOf(request: CustomMcpProbeRequest): Promise<CustomMcpResult<ResolvedSecret>> {
    const url = this.parseUrl(request.url);
    if (!url.ok) return failed(url.error);
    if (request.auth === "none") {
      return {
        ok: true,
        value: {
          secret: { url: url.url, header: null, key: null },
          origin: url.origin,
          host: url.host,
          oauth: null,
        },
      };
    }
    if (request.auth === "oauth2") {
      if (request.draftId === undefined || request.completionCode === undefined) {
        return failed("authorization_required");
      }
      const db = this.deps.db();
      const draft = db.connectionDrafts.get(request.draftId);
      const held = db.connectionDrafts.held(
        request.draftId,
        await hashOAuthNonce(request.completionCode),
      );
      if (
        draft === null ||
        held === null ||
        held.sealed === null ||
        draft.connectorId !== CUSTOM_MCP_OAUTH_DRAFT_CONNECTOR
      ) {
        return failed("authorization_required");
      }
      const opened = await this.deps.credentials.openPendingCustomMcp(
        held.connectionId,
        held.sealed,
      );
      if (opened?.oauth == null || opened.url !== url.url) return failed("authorization_required");
      return {
        ok: true,
        value: {
          secret: { url: opened.url, header: "authorization", key: opened.oauth.accessToken },
          origin: url.origin,
          host: url.host,
          oauth: {
            authOrigin: new URL(opened.oauth.issuer).origin,
            draftId: request.draftId,
            connectionId: held.connectionId,
            held: { sealed: held.sealed, tokenExpiresAt: held.tokenExpiresAt },
          },
        },
      };
    }
    const header = request.header?.trim() ?? "";
    const key = request.key ?? "";
    if (
      !CUSTOM_MCP_HEADER_PATTERN.test(header) ||
      key.trim() === "" ||
      key.length > CUSTOM_MCP_KEY_MAX ||
      /[\r\n]/.test(key)
    ) {
      return failed("invalid_auth");
    }
    return {
      ok: true,
      value: {
        secret: { url: url.url, header, key: key.trim() },
        origin: url.origin,
        host: url.host,
        oauth: null,
      },
    };
  }

  private async list(
    secret: CustomMcpSecret,
    host: string,
    bearer?: ConnectorCredentials,
  ): Promise<ListedMcpTool[] | null> {
    try {
      return await probeCustomMcp(
        secret.url,
        customMcpFetch({
          host,
          secret,
          fetch: this.deps.fetch,
          rateLimiter: await this.deps.rateLimiter(`probe:${host}`),
          ...(this.deps.devLoopbackOrigin === undefined
            ? {}
            : { devLoopbackOrigin: this.deps.devLoopbackOrigin }),
          ...(bearer === undefined ? {} : { bearer }),
        }),
      );
    } catch (error) {
      if (error instanceof ConnectorToolError) return null;
      throw error;
    }
  }

  private planFull(): number | null {
    const max = this.deps.maxServers();
    return this.live().length >= max ? max : null;
  }

  /** 探测（不落库）：`initialize` + `tools/list` → 复核行。本档已满先拒（不探测）。 */
  async probe(request: CustomMcpProbeRequest): Promise<CustomMcpResult<CustomMcpProbeView>> {
    const full = this.planFull();
    if (full !== null) return failed("plan_limit", full);
    const parsed = await this.secretOf(request);
    if (!parsed.ok) return parsed;
    const { secret, origin, host } = parsed.value;
    const listed = await this.list(secret, host);
    if (listed === null) return failed("unreachable");
    if (listed.length === 0) return failed("no_tools");
    const config = await this.deps.config();
    const slug = suggestCustomMcpSlug(host, this.deps.db().customMcp.slugs());
    const tools = await reviewMcpTools({ slug, host, tools: listed, money: config.money });
    return {
      ok: true,
      value: {
        origin,
        authOrigin: parsed.value.oauth?.authOrigin ?? null,
        suggestedSlug: slug,
        snapshotHash: await customMcpSnapshotHash(tools),
        maxEnabledTools: config.maxEnabledToolsPerServer,
        tools: tools.map((tool) => toolView({ ...tool, enabled: !tool.oversized, level: "send" })),
      },
    };
  }

  /** 保存即冻结（ADR-0293 §3）：再探测一次，清单须与所有者复核的那份一致。 */
  async save(
    request: CustomMcpSaveRequest,
    client: string,
  ): Promise<CustomMcpResult<{ readonly connectionId: string }>> {
    const full = this.planFull();
    if (full !== null) return failed("plan_limit", full);
    const db = this.deps.db();
    if (!CUSTOM_MCP_SLUG_PATTERN.test(request.slug)) return failed("invalid_slug");
    if (db.customMcp.slugs().has(request.slug)) return failed("slug_taken");
    const ownerNote = request.ownerNote.trim();
    if (!validOwnerNote(ownerNote)) {
      return failed("invalid_note");
    }
    const parsed = await this.secretOf(request);
    if (!parsed.ok) return parsed;
    const { secret, origin, host, oauth } = parsed.value;
    const listed = await this.list(secret, host);
    if (listed === null) return failed("unreachable");
    if (listed.length === 0) return failed("no_tools");
    const config = await this.deps.config();
    const tools = await reviewMcpTools({
      slug: request.slug,
      host,
      tools: listed,
      money: config.money,
    });
    if ((await customMcpSnapshotHash(tools)) !== request.snapshotHash)
      return failed("snapshot_changed");
    const settings = resolveToolSettings(tools, request.tools, config.maxEnabledToolsPerServer);
    if (!settings.ok) return failed(settings.error);
    // 探测是异步的：期间别的请求可能已经占了 slug / 名额，落库前同步段里再判一次
    if (this.planFull() !== null) return failed("plan_limit", this.deps.maxServers());
    if (db.customMcp.slugs().has(request.slug)) return failed("slug_taken");
    // OAuth：连接 id 与密封（URL + token）都是授权回调时备好的，原样落进连接
    const connectionId = oauth?.connectionId ?? db.connections.newId();
    const sealed =
      oauth === null
        ? await this.deps.credentials.sealCustomMcp(connectionId, secret)
        : oauth.held.sealed;
    if (db.customMcp.slugs().has(request.slug) || this.planFull() !== null) {
      return failed("slug_taken");
    }
    if (
      oauth !== null &&
      db.connectionDrafts.held(
        oauth.draftId,
        await hashOAuthNonce(request.completionCode ?? ""),
      ) === null
    ) {
      return failed("authorization_required");
    }
    db.connections.create({
      connectionId,
      connectorId: customMcpConnectorId(request.slug),
      alias: request.slug,
      externalAccount: origin,
      externalSubject: origin,
      scopes: [],
    });
    db.connectionSecrets.put(connectionId, sealed, oauth?.held.tokenExpiresAt ?? null, null);
    db.customMcp.create({
      connectionId,
      slug: request.slug,
      origin,
      host,
      auth: request.auth,
      authOrigin: oauth?.authOrigin ?? null,
      ownerNote,
      snapshotHash: request.snapshotHash,
      tools,
      settings: settings.settings,
    });
    if (oauth !== null) {
      db.connectionDrafts.settle(oauth.draftId, {
        status: "active",
        connectionId,
        reconnected: false,
        externalAccount: origin,
      });
    }
    this.deps.audit("connection_created", {
      connectionId,
      connector: customMcpConnectorId(request.slug),
      client,
      tools: tools.length,
      enabled: [...settings.settings.values()].filter((setting) => setting.enabled).length,
    });
    return { ok: true, value: { connectionId } };
  }

  /** 复核页 / 连接详情的视图。 */
  async view(connectionId: string): Promise<CustomMcpResult<CustomMcpServerView>> {
    const entry = this.live().find(({ server }) => server.connectionId === connectionId);
    if (entry === undefined) return failed("not_found");
    const { server } = entry;
    return {
      ok: true,
      value: {
        connectionId,
        slug: server.slug,
        origin: server.origin,
        auth: server.auth,
        authOrigin: server.authOrigin,
        pendingAuthOrigin: server.pendingAuthOrigin,
        ownerNote: server.ownerNote,
        status: server.status,
        planLimited: this.planLimited().has(connectionId),
        maxEnabledTools: (await this.deps.config()).maxEnabledToolsPerServer,
        tools: this.deps
          .db()
          .customMcp.tools(connectionId)
          .map((tool) => toolView(tool)),
      },
    };
  }

  /**
   * 改叠加层 / 备注（ADR-0293 §4）：不重新冻结、记审计。下调级别只能在这里（设置页）做，污染 Run 里的模型无从提议。回被停用 / 降级的
   * tool 名（调用方移出各 bot 的已加载集）。
   */
  async updateOverlay(
    connectionId: string,
    request: CustomMcpOverlayRequest,
    client: string,
  ): Promise<CustomMcpResult<CustomMcpServerView>> {
    const entry = this.live().find(({ server }) => server.connectionId === connectionId);
    if (entry === undefined) return failed("not_found");
    let ownerNote: string | undefined;
    if (request.ownerNote !== undefined) {
      ownerNote = request.ownerNote.trim();
      if (!validOwnerNote(ownerNote)) {
        return failed("invalid_note");
      }
    }
    const db = this.deps.db();
    const stored = db.customMcp.tools(connectionId);
    const merged: Record<string, CustomMcpToolSetting> = Object.fromEntries(
      stored.map((tool) => [
        tool.remoteName,
        mergeToolSetting(
          { enabled: tool.enabled, level: tool.level },
          request.tools[tool.remoteName],
        ),
      ]),
    );
    for (const remote of Object.keys(request.tools)) {
      if (!(remote in merged)) return failed("unknown_tool");
    }
    const config = await this.deps.config();
    const settings = resolveToolSettings(stored, merged, config.maxEnabledToolsPerServer);
    if (!settings.ok) return failed(settings.error);
    const changed = stored.filter((tool) => {
      const next = settings.settings.get(tool.remoteName);
      return next !== undefined && (next.enabled !== tool.enabled || next.level !== tool.level);
    }).length;
    db.customMcp.updateOverlay({
      connectionId,
      ...(ownerNote === undefined ? {} : { ownerNote }),
      settings: settings.settings,
    });
    this.deps.audit("mcp_server_reviewed", {
      connectionId,
      connector: customMcpConnectorId(entry.server.slug),
      via: "overlay",
      changedTools: changed,
      noteChanged: ownerNote !== undefined && ownerNote !== entry.server.ownerNote,
      client,
    });
    return this.view(connectionId);
  }

  /** 已保存 server 的探测句柄（凭据现解；OAuth 的 token 由凭据仓给、到期先刷新）。 */
  private async storedListing(
    server: StoredMcpServer,
    connection: Connection,
  ): Promise<{ listed: ListedMcpTool[] | null }> {
    let access: { secret: CustomMcpSecret; bearer?: ConnectorCredentials };
    try {
      access = await this.accessOf(server, connection);
    } catch {
      return { listed: null };
    }
    return { listed: await this.list(access.secret, server.host, access.bearer) };
  }

  /** 一台 server 在冻结的授权服务器上的 OAuth 适配器（刷新 / 撤销 / 重新授权用）。 */
  private providerFor(
    server: Pick<StoredMcpServer, "origin" | "host">,
    url: string,
    issuer: string,
  ): OAuthProviderAdapter | null {
    let issuerHost: string;
    try {
      issuerHost = new URL(issuer).hostname;
    } catch {
      return null;
    }
    return customMcpOAuthProvider({
      target: { url, host: server.host, origin: server.origin },
      issuer,
      issuerHost,
      fetch: this.deps.fetch,
      registrations: this.deps.registrations,
      now: this.deps.now,
      ...(this.deps.devLoopbackOrigin === undefined
        ? {}
        : { devLoopbackOrigin: this.deps.devLoopbackOrigin }),
    });
  }

  /** 已保存 server 的出网凭据：静态 key 直接给；OAuth 给凭据仓的 bearer 源。 */
  private async accessOf(
    server: StoredMcpServer,
    connection: Connection,
  ): Promise<{ secret: CustomMcpSecret; bearer?: ConnectorCredentials }> {
    const opened = await this.deps.credentials.openCustomMcp(server.connectionId);
    const secret: CustomMcpSecret = { url: opened.url, header: opened.header, key: opened.key };
    if (server.auth !== "oauth2") return { secret };
    const provider =
      opened.oauthIssuer === null ? null : this.providerFor(server, opened.url, opened.oauthIssuer);
    if (provider === null) {
      throw new ConnectorToolError("connection_unavailable", "this server needs to be reconnected");
    }
    return {
      secret: { url: opened.url, header: null, key: null },
      bearer: this.deps.credentials.credentialsFor(connection, provider.refresher),
    };
  }

  /** diff 规则（ADR-0293 §4）：新增的默认关、级别「发出」；改过的级别重置为「发出」、启用保留；没变的照旧；删掉的移除。 */
  private async diff(
    server: StoredMcpServer,
    listed: readonly ListedMcpTool[],
  ): Promise<{
    tools: ReviewedMcpTool[];
    views: CustomMcpToolView[];
    removed: StoredMcpTool[];
    snapshotHash: string;
    defaults: Record<string, CustomMcpToolSetting>;
  }> {
    const config = await this.deps.config();
    const stored = new Map(
      this.deps
        .db()
        .customMcp.tools(server.connectionId)
        .map((tool) => [tool.remoteName, tool]),
    );
    const tools = await reviewMcpTools({
      slug: server.slug,
      host: server.host,
      tools: listed,
      money: config.money,
    });
    const defaults: Record<string, CustomMcpToolSetting> = {};
    const views = tools.map((tool) => {
      const before = stored.get(tool.remoteName);
      const change =
        before === undefined ? "new" : before.hash === tool.hash ? "unchanged" : "changed";
      const setting: CustomMcpToolSetting =
        change === "new"
          ? { enabled: false, level: "send" }
          : change === "changed"
            ? { enabled: (before?.enabled ?? false) && !tool.oversized, level: "send" }
            : {
                enabled: (before?.enabled ?? false) && !tool.oversized,
                level: tool.moneyLocked ? "send" : (before?.level ?? "send"),
              };
      defaults[tool.remoteName] = setting;
      return toolView({ ...tool, ...setting }, change);
    });
    const seen = new Set(tools.map((tool) => tool.remoteName));
    return {
      tools,
      views,
      removed: [...stored.values()].filter((tool) => !seen.has(tool.remoteName)),
      snapshotHash: await customMcpSnapshotHash(tools),
      defaults,
    };
  }

  /** 刷新（所有者手动，或待复核时进 diff 复核）：重新探测出 diff，不落库。 */
  async refresh(connectionId: string): Promise<CustomMcpResult<CustomMcpRefreshView>> {
    const entry = this.live().find(({ server }) => server.connectionId === connectionId);
    if (entry === undefined) return failed("not_found");
    const { listed } = await this.storedListing(entry.server, entry.connection);
    if (listed === null) return failed("unreachable");
    const diff = await this.diff(entry.server, listed);
    return {
      ok: true,
      value: {
        snapshotHash: diff.snapshotHash,
        authOriginChange:
          entry.server.pendingAuthOrigin === null
            ? null
            : { from: entry.server.authOrigin, to: entry.server.pendingAuthOrigin },
        tools: diff.views,
        removed: diff.removed.map((tool) => ({ remoteName: tool.remoteName, name: tool.name })),
        maxEnabledTools: (await this.deps.config()).maxEnabledToolsPerServer,
      },
    };
  }

  /** 确认 diff 后重新冻结：再探测一次，须与所有者看到的 diff 同一份快照。 */
  async refreeze(
    connectionId: string,
    request: CustomMcpRefreezeRequest,
    client: string,
  ): Promise<CustomMcpResult<CustomMcpServerView>> {
    const entry = this.live().find(({ server }) => server.connectionId === connectionId);
    if (entry === undefined) return failed("not_found");
    const { listed } = await this.storedListing(entry.server, entry.connection);
    if (listed === null) return failed("unreachable");
    const diff = await this.diff(entry.server, listed);
    if (diff.snapshotHash !== request.snapshotHash) return failed("snapshot_changed");
    const asked: CustomMcpToolSettings = request.tools;
    const merged = Object.fromEntries(
      Object.entries(diff.defaults).map(([remote, setting]) => [
        remote,
        mergeToolSetting(setting, asked[remote]),
      ]),
    );
    for (const remote of Object.keys(asked)) {
      if (!(remote in merged)) return failed("unknown_tool");
    }
    const config = await this.deps.config();
    const settings = resolveToolSettings(diff.tools, merged, config.maxEnabledToolsPerServer);
    if (!settings.ok) return failed(settings.error);
    this.deps.db().customMcp.refreeze({
      connectionId,
      snapshotHash: diff.snapshotHash,
      tools: diff.tools,
      settings: settings.settings,
    });
    this.deps.audit("mcp_server_reviewed", {
      connectionId,
      connector: customMcpConnectorId(entry.server.slug),
      via: "refreeze",
      added: diff.views.filter((view) => view.change === "new").length,
      changed: diff.views.filter((view) => view.change === "changed").length,
      removed: diff.removed.length,
      authServerChanged: entry.server.pendingAuthOrigin !== null,
      client,
    });
    return this.view(connectionId);
  }

  /** 降档后选保留哪几个（ADR-0298 §5）：至多本档上限个，只认未删除的 server。 */
  keep(connectionIds: readonly string[]): CustomMcpResult<null> {
    const live = new Set(this.live().map(({ server }) => server.connectionId));
    const unique = [...new Set(connectionIds)];
    if (unique.some((id) => !live.has(id))) return failed("not_found");
    if (unique.length > this.deps.maxServers()) return failed("plan_limit", this.deps.maxServers());
    this.deps.db().customMcp.setKept(unique);
    return { ok: true, value: null };
  }

  /**
   * 一个（Run, server）的会话：凭据现解；首次调用比对冻结快照，有差异即转待复核并通知（`onChanged`）。
   */
  async session(
    runtime: CustomMcpRuntime,
    onChanged: (server: StoredMcpServer) => void,
  ): Promise<CustomMcpSession> {
    const access = await this.accessOf(runtime.server, runtime.connection);
    return new CustomMcpSession({
      url: access.secret.url,
      fetch: customMcpFetch({
        host: runtime.server.host,
        secret: access.secret,
        fetch: this.deps.fetch,
        rateLimiter: await this.deps.rateLimiter(runtime.manifest.id),
        ...(this.deps.devLoopbackOrigin === undefined
          ? {}
          : { devLoopbackOrigin: this.deps.devLoopbackOrigin }),
        ...(access.bearer === undefined ? {} : { bearer: access.bearer }),
      }),
      // 授权服务器换了、还没复核（ADR-0293 §4：视同 server 变更）：整台 server 的 tool 一律当作变了，不发请求
      frozen:
        runtime.server.pendingAuthOrigin === null
          ? new Map(runtime.tools.map((tool) => [tool.remoteName, tool.hash]))
          : new Map(),
      // 有任何差异：转待复核（已是的不动）、按 server 去重通知所有者（去重在 `onChanged` 里按 24 h 占位）
      onDrift: () => {
        // 换授权服务器的待复核是所有者自己重新授权时就知道的，不再推送
        if (runtime.server.pendingAuthOrigin !== null) return;
        this.deps.db().customMcp.markNeedsReview(runtime.server.connectionId);
        onChanged(runtime.server);
      },
    });
  }

  /**
   * OAuth 授权的发起（SIGLA-2406，ADR-0293 §2）：新加（`url`，授权先于探测，草稿挂在占位 connector 上、URL 密封暂存）或重新授权已有的
   *（`connectionId`，URL 从密封凭据里读回）。发现授权服务器（重新授权时冻结的仍被列着就沿用）→ 准备 client 身份 → 建草稿 → 回授权
   * URL。之后的交接、轮询、完成码与官方目录 connector 同一套（ADR-0295 §5 / ADR-0302）。
   */
  async startOAuth(input: {
    readonly ownerId: string;
    readonly target: { readonly url: string } | { readonly connectionId: string };
    readonly client: ConnectClient;
    readonly redirectUri: string;
    readonly returnOrigin: string | null;
  }): Promise<
    | { readonly ok: true; readonly view: AuthorizeConnectionView }
    | { readonly ok: false; readonly error: CustomMcpAuthorizeFailure; readonly max?: number }
  > {
    const db = this.deps.db();
    let url: string;
    let server: Pick<StoredMcpServer, "origin" | "host">;
    let frozenIssuer: string | null = null;
    let connectorId: string;
    let targetConnectionId: string | null = null;
    if ("url" in input.target) {
      const full = this.planFull();
      if (full !== null) return failed("plan_limit", full);
      const parsed = this.parseUrl(input.target.url);
      if (!parsed.ok) return failed(parsed.error);
      url = parsed.url;
      server = { origin: parsed.origin, host: parsed.host };
      connectorId = CUSTOM_MCP_OAUTH_DRAFT_CONNECTOR;
    } else {
      const stored = db.customMcp.get(input.target.connectionId);
      const connection = db.connections.get(input.target.connectionId);
      if (
        stored === null ||
        stored.auth !== "oauth2" ||
        connection === null ||
        connection.status === "disconnected"
      ) {
        return { ok: false, error: "connection_not_found" };
      }
      let opened;
      try {
        opened = await this.deps.credentials.openCustomMcp(stored.connectionId, {
          allowNeedsReauth: true,
        });
      } catch {
        return { ok: false, error: "connection_not_found" };
      }
      url = opened.url;
      server = stored;
      frozenIssuer = opened.oauthIssuer;
      connectorId = customMcpConnectorId(stored.slug);
      targetConnectionId = stored.connectionId;
    }
    const issuer = await resolveCustomMcpIssuer(
      { url, ...server },
      {
        fetch: this.deps.fetch,
        preferred: frozenIssuer,
        ...(this.deps.devLoopbackOrigin === undefined
          ? {}
          : { devLoopbackOrigin: this.deps.devLoopbackOrigin }),
      },
    );
    if (issuer === null) return failed("auth_server_invalid");
    const provider = this.providerFor(server, url, issuer.issuer);
    if (provider === null) return failed("auth_server_invalid");
    try {
      await provider.prepare?.(input.redirectUri);
    } catch {
      return failed("auth_server_invalid");
    }
    const nonce = newOAuthNonce();
    const pkce = await newPkcePair();
    // 新加：先预分配连接 id 把 URL 密封好（AAD 绑这个 id），再在同一同步段里建草稿与暂存行
    const pendingConnectionId = targetConnectionId === null ? db.connections.newId() : null;
    const sealedUrl =
      pendingConnectionId === null
        ? null
        : await this.deps.credentials.sealCustomMcp(pendingConnectionId, {
            url,
            header: null,
            key: null,
          });
    const draft = db.connectionDrafts.create({
      connectorId,
      client: input.client,
      botIds: [],
      nonceHash: await hashOAuthNonce(nonce),
      codeVerifier: pkce.verifier,
      redirectUri: input.redirectUri,
      ttlMs: CONNECTION_DRAFT_TTL_MS,
      targetConnectionId,
      returnOrigin: input.client === "web" ? input.returnOrigin : null,
    });
    if (pendingConnectionId !== null && sealedUrl !== null) {
      db.mcpOAuthPending.put(draft.draftId, {
        connectionId: pendingConnectionId,
        sealed: sealedUrl,
        origin: server.origin,
        host: server.host,
      });
    }
    const state = await sealConnectOAuthState(await this.deps.stateKey(), {
      ownerId: input.ownerId,
      draftId: draft.draftId,
      nonce,
      issuer: issuer.issuer,
      client: input.client,
      connectorId,
      expiresAt: Date.parse(draft.expiresAt),
    });
    return {
      ok: true,
      view: {
        draftId: draft.draftId,
        authorizeUrl: provider.authorizeUrl({
          redirectUri: input.redirectUri,
          scopes: [],
          state,
          codeChallenge: pkce.challenge,
        }),
      },
    };
  }

  /**
   * OAuth 回调（Worker 已解开 `state`）：原子消费草稿 → 核 issuer（RFC 9207）→ 换 token。
   * - 新加：URL 与 token 一起密封暂存进草稿、转 `confirming` 并给完成码——发起端带完成码去探测、复核、保存（保存才落连接）；
   * - 重新授权：写回同一连接；授权服务器 origin 与冻结的不同 → 视同 server 变更，转待复核、复核确认前整台 server 不可用（ADR-0293 §4）。
   */
  async completeOAuth(input: {
    readonly state: ConnectOAuthState;
    readonly code: string | undefined;
    readonly error: string | undefined;
    readonly iss: string | undefined;
  }): Promise<CompleteAuthorizationResult> {
    const { state } = input;
    const db = this.deps.db();
    const draft = db.connectionDrafts.consume(state.draftId, await hashOAuthNonce(state.nonce));
    if (draft === null || draft.connectorId !== state.connectorId) {
      return { outcome: "rejected", completionCode: null, returnOrigin: null };
    }
    const { returnOrigin } = draft;
    const fail = (failure: ConnectionDraftFailure): CompleteAuthorizationResult => {
      this.deps.db().connectionDrafts.settle(draft.draftId, { status: "failed", failure });
      return { outcome: "failed", completionCode: null, returnOrigin };
    };
    const pending =
      draft.targetConnectionId === null ? db.mcpOAuthPending.take(draft.draftId) : null;
    if (input.error !== undefined || input.code === undefined) {
      return fail(input.error === "access_denied" ? "denied" : "error");
    }
    // 连接目标：新加的从暂存行解出 URL；重新授权的从连接的密封凭据读回
    let url: string;
    let server: Pick<StoredMcpServer, "origin" | "host">;
    let stored: StoredMcpServer | null = null;
    if (draft.targetConnectionId === null) {
      if (pending === null) return fail("error");
      const opened = await this.deps.credentials.openPendingCustomMcp(
        pending.connectionId,
        pending.sealed,
      );
      if (opened === null) return fail("error");
      url = opened.url;
      server = { origin: pending.origin, host: pending.host };
    } else {
      stored = db.customMcp.get(draft.targetConnectionId);
      if (stored === null || stored.auth !== "oauth2") return fail("error");
      try {
        url = (
          await this.deps.credentials.openCustomMcp(stored.connectionId, {
            allowNeedsReauth: true,
          })
        ).url;
      } catch {
        return fail("error");
      }
      server = stored;
    }
    const provider = this.providerFor(server, url, state.issuer);
    if (provider === null || !provider.issuerMatches(input.iss)) return fail("error");
    let tokens: Awaited<ReturnType<OAuthProviderAdapter["exchange"]>>;
    try {
      // 再发现一次：受保护资源元数据此刻必须仍列着发起时的授权服务器（中途换了 → 失败，不用别的授权服务器换来的 token）
      await provider.prepare?.(draft.redirectUri);
      tokens = await provider.exchange({
        code: input.code,
        redirectUri: draft.redirectUri,
        codeVerifier: draft.codeVerifier,
      });
    } catch {
      return fail("error");
    }
    const oauth = {
      issuer: state.issuer,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
    const authOrigin = new URL(state.issuer).origin;
    const expiresAt = new Date(tokens.expiresAt).toISOString();
    const discard = (failure: ConnectionDraftFailure): CompleteAuthorizationResult => {
      void provider.revoke(tokens.refreshToken ?? tokens.accessToken).catch(() => undefined);
      return fail(failure);
    };
    if (stored === null) {
      if (pending === null) return discard("error");
      let sealed;
      try {
        sealed = await this.deps.credentials.sealCustomMcp(
          pending.connectionId,
          { url, header: null, key: null },
          oauth,
        );
      } catch {
        return discard("error");
      }
      const completionCode = newOAuthNonce();
      this.deps.db().connectionDrafts.hold(
        draft.draftId,
        {
          connectionId: pending.connectionId,
          sealed,
          tokenExpiresAt: expiresAt,
          externalSubject: server.origin,
          externalAccount: server.origin,
          scopes: tokens.scopes,
        },
        { completionHash: await hashOAuthNonce(completionCode), ttlMs: CONNECTION_DRAFT_TTL_MS },
      );
      return { outcome: "confirming", completionCode, returnOrigin };
    }
    let sealed;
    try {
      sealed = await this.deps.credentials.sealCustomMcp(
        stored.connectionId,
        { url, header: null, key: null },
        oauth,
      );
    } catch {
      return discard("error");
    }
    // 以下在一个同步段里：凭据、连接状态、授权服务器变更、草稿结论一起提交
    const after = this.deps.db();
    const connection = after.connections.get(stored.connectionId);
    if (connection === null || connection.status === "disconnected") return discard("error");
    after.connections.reauthorized(stored.connectionId, server.origin, tokens.scopes);
    after.connectionSecrets.put(stored.connectionId, sealed, expiresAt, null);
    after.customMcp.setPendingAuthOrigin(stored.connectionId, authOrigin);
    after.connectionDrafts.settle(draft.draftId, {
      status: "active",
      connectionId: stored.connectionId,
      reconnected: true,
      externalAccount: server.origin,
    });
    this.deps.audit("connection_reauthorized", {
      connectionId: stored.connectionId,
      connector: customMcpConnectorId(stored.slug),
      authServerChanged: stored.authOrigin !== authOrigin,
      client: draft.client,
    });
    return { outcome: "connected", completionCode: null, returnOrigin };
  }
}
