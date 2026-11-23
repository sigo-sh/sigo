import {
  createToolRegistry,
  taintsContext,
  type ConnectorManifest,
  type RunSource,
  type SkillInContext,
  type TaintSource,
  type ToolRegistry,
} from "@sigla/agent-tooling";
import {
  telegramLinkReceipt,
  type Approval,
  type ApprovalService,
  type AuditStage,
  type KekRing,
} from "@sigla/bot/server";
import {
  calendarWriteAdapter,
  chooseConnection,
  closedConnectorsOf,
  ConnectionAuthorizationService,
  ConnectionCredentialStore,
  ConnectionLinkService,
  connectorHttpFor,
  connectorLogLine,
  CUSTOM_MCP_OAUTH_DRAFT_CONNECTOR,
  CustomMcpService,
  customMcpWriteAdapter,
  driveApiFor,
  DrivePickerService,
  driveWriteAdapter,
  ExternalWriteService,
  gmailApiFor,
  gmailWriteAdapter,
  GOOGLE_DRIVE_CONNECTOR_ID,
  isBuiltinConnection,
  isCustomMcpToolName,
  isExternalWriteTool,
  mcpArgsGate,
  McpSession,
  McpSessionPool,
  newLinkNonce,
  notionWriteAdapter,
  oauthProviderFor,
  parseCustomMcpArgs,
  readMailboxDelta,
  readUpcomingEvents,
  runCustomMcpRead,
  runServiceConnectorTool,
  scopesCover,
  TELEGRAM_CONNECTOR_ID,
  TelegramBotApi,
  telegramStopCallbackData,
  telegramWriteAdapter,
  TokenBucket,
  withoutConnectionField,
  type AuthorizeConnectionRequest,
  type AuthorizeConnectionView,
  type AutoOwnWriteLimits,
  type CalendarEventReading,
  type CompleteAuthorizationResult,
  type CompleteLinkResult,
  type CompletePickerResult,
  type ConfirmConnectionResult,
  type ConnectClient,
  type Connection,
  type ConnectionDraftView,
  type ConnectOAuthState,
  type ConnectorCatalogEntryView,
  type ConnectorEnvironment,
  type ConnectorRateLimit,
  type ConnectorRetentionConfig,
  type ContentProvenance,
  type CustomMcpAuthorizeFailure,
  type CustomMcpAuthorizeRequest,
  type CustomMcpConfig,
  type CustomMcpRuntime,
  type CustomMcpSession,
  type ExternalWriteIntent,
  type ExternalWriteRequestResult,
  type ExternalWriteResult,
  type LinkConnectionRequest,
  type MailboxReading,
  type McpOverlayDrift,
  type OpenedPicker,
  type ReleaseGates,
  type ServiceToolResult,
  type StartAuthorizationResult,
  type StartLinkResult,
  type StartPickerResult,
  type StoredMcpServer,
  type TelegramBotConfig,
} from "@sigla/connectors/server";

import { externalWriteApprovalPort } from "./externalWriteApprovalPort";
import type { OwnerStores } from "./ownerStores";
import { BOT_REGISTRY_OPTIONS, BOT_TOOL_REGISTRATIONS, botToolRegistry } from "./toolPacks";

// 所有者 DO 里的外部服务 connector（SIGLA-2391 / SIGLA-2393，ADR-0288 §6 / ADR-0289）：授权流用例（含待确认与完成码）、连接凭据
//（single-flight 刷新）、断开与撤销、按 connector 的令牌桶、tool 执行入口（Routine 撞上待重新授权的连接即推送所有者，24 h 按连接
// 去重）。凭据与刷新状态都在这个 DO 实例里；令牌桶是内存态（DO 驱逐即重置，限速本就是尽力而为）。

/** 1:1（ADR-0306 §3）：这个 Telegram 账号已绑给别的 Sigla 账号。 */
const TELEGRAM_TAKEN_HINT =
  "This Telegram account is already connected to another Sigla account. Disconnect it there first, then connect it here.";
/** 每网一个（ADR-0306 §3，review S5）：本 Sigla 账号已绑着另一个 Telegram 账号。 */
const TELEGRAM_ANOTHER_ACCOUNT_HINT =
  "Your Sigla account is already connected to another Telegram account. Disconnect that one in the Sigla app first, then connect this one.";

function refusalHint(refuse: "account_taken" | "limit"): string {
  return refuse === "account_taken" ? TELEGRAM_TAKEN_HINT : TELEGRAM_ANOTHER_ACCOUNT_HINT;
}

/** Routine 撞上 `needs_reauth` 的推送按连接去重的窗口（ADR-0289 §7）。 */
export const REAUTH_NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 断开的结果：哪些 bot 失去了访问（调用方移出已加载的 tool）。 */
export type DisconnectResult =
  | { readonly ok: true; readonly botIds: readonly string[] }
  | { readonly ok: false; readonly reason: "connection_not_found" | "builtin" };

const CATALOG_MANIFESTS = BOT_TOOL_REGISTRATIONS.filter(
  (registration): registration is ConnectorManifest =>
    "kind" in registration && registration.kind === "service",
);

function manifestOf(connectorId: string): ConnectorManifest | undefined {
  return CATALOG_MANIFESTS.find((manifest) => manifest.id === connectorId);
}

/** `mcp_server_changed` 推送按 server 去重的窗口（ADR-0293 §4）。 */
const MCP_SERVER_CHANGED_DEDUPE_MS = 24 * 60 * 60 * 1000;

/** 形如 `mcp_<slug>` 的 connector id（官方目录的 id 没有这个前缀）。 */
function isCustomMcpConnectorIdLike(connectorId: string): boolean {
  return connectorId.startsWith("mcp_");
}

function connectorTitleOf(connectorId: string): string {
  return manifestOf(connectorId)?.title ?? connectorId;
}

/** 带发布闸的 connector：没读到 KV 前按它们关着（fail-closed）。 */
const GATED_CONNECTORS: ReadonlySet<string> = new Set(
  CATALOG_MANIFESTS.filter((manifest) => manifest.releaseGated === true).map(
    (manifest) => manifest.id,
  ),
);

/** 连接已授予的 scope 够不够开写（ADR-0290 §4）：没有写 scope 的 connector（HL、只读 connector）恒 true。 */
export function connectionWriteAuthorized(connection: Connection): boolean {
  const writeScopes = manifestOf(connection.connectorId)?.oauth?.writeScopes ?? [];
  return scopesCover(connection.scopes, writeScopes);
}

export interface OwnerConnectorsDeps {
  readonly db: () => OwnerStores;
  readonly ownerId: () => string;
  readonly keks: () => Promise<KekRing>;
  readonly stateKeys: () => Promise<CryptoKey[]>;
  /** 每次现读（Google OAuth app 配置、出网 fetch、时钟）。 */
  readonly environment: () => ConnectorEnvironment;
  readonly rateLimit: () => Promise<ConnectorRateLimit>;
  readonly maxConnections: () => Promise<number>;
  /** 自有写自动执行的两个上限（KV，SIGLA-2395）。 */
  readonly autoOwnWriteLimits: () => Promise<AutoOwnWriteLimits>;
  /** 留存天数与每日调用上限（KV，SIGLA-2398）。 */
  readonly retentionConfig: () => Promise<ConnectorRetentionConfig>;
  /** Routine 撞上待重新授权的连接（去重已占位）：推送所有者 `connection_needs_reauth`。 */
  readonly notifyNeedsReauth: (connection: Connection, title: string) => Promise<void>;
  /** 自加 MCP 的清单变了（去重已占位，24 h / server，ADR-0293 §4）：推送所有者 `mcp_server_changed`。 */
  readonly notifyMcpServerChanged: (server: StoredMcpServer) => Promise<void>;
  /** 审计（所有者级，`bot_id` 为空）。 */
  readonly audit: (stage: AuditStage, detail: Readonly<Record<string, unknown>>) => void;
  /** 审批用例（对外写建卡 / 执行，SIGLA-2394）。 */
  readonly approvals: () => ApprovalService;
  /** Routine 来源的对外写确认卡：推送所有者回到该 Run 的线程。 */
  readonly routineApproval: (approval: Approval) => Promise<void>;
  /** 官方目录 MCP 叠加层漂移（ADR-0291 §3.4）：告警运维，不打扰所有者。 */
  readonly catalogDrift: (manifest: ConnectorManifest, drift: readonly McpOverlayDrift[]) => void;
  /** 本环境的 Telegram 平台 bot（SIGLA-2400）；没配 → null。每次现读。 */
  readonly telegram: () => TelegramBotConfig | null;
  /**
   * `telegram` 连接落成（回执发出之前）：Channel 身份与 topic 随同一次绑定开通（ADR-0306 §3，SIGLA-2467）。`taken` = 这个账号已归别的
   * 所有者（1:1，SIGLA-2473）——这次绑定撤回。
   */
  readonly telegramLinked: (chatId: string) => Promise<"established" | "taken" | "another_account">;
  /** 这个 Telegram 账号能不能绑给本所有者（1:1，SIGLA-2473）：已归别的所有者 → false。 */
  readonly telegramAccountFree: (chatId: string) => Promise<boolean>;
  /** `telegram` 连接断开之后：Channel 身份一起解绑（ADR-0306 §12）；`notify` = 给 Telegram 发「已解绑」。 */
  readonly telegramUnlinked: (chatId: string, notify: boolean) => Promise<void>;
  /** 发送回 403（所有者拉黑了 bot）：Channel 身份同时停用（ADR-0306 §8）。 */
  readonly telegramBlocked: (chatId: string) => void;
  /** 发布闸 / 紧急关停（KV，SIGLA-2402）。每次现读。 */
  readonly releaseGates: () => Promise<ReleaseGates>;
  /** 自加 MCP 的运维配置（KV：每 server 启用 tool 上限、资金锁名单，SIGLA-2405）。 */
  readonly customMcpConfig: () => Promise<CustomMcpConfig>;
  /** 本档的自加 server 上限（权益 `bot.custom_mcp_servers.max`，ADR-0298 §5；Infinity = 不限）。 */
  readonly customMcpMax: () => number;
  /** 仅本地开发（`SIGLA_ENV=local`）：本机替身 MCP server 的 origin；部署环境恒 undefined。 */
  readonly customMcpDevLoopbackOrigin?: string | undefined;
}

/** 闸关着时对外的同一个说法（不提「即将推出」，ADR-0291 §3.6）。 */
function closedFailure(title: string) {
  return {
    output: { error: "connector_unavailable", message: `${title} is not available right now` },
    errorCode: "connector_unavailable",
    taintSources: [],
    reauthConnectionId: null,
  } as const;
}

export class OwnerConnectors {
  private readonly deps: OwnerConnectorsDeps;
  private readonly credentials: ConnectionCredentialStore;
  private readonly buckets = new Map<string, { limit: ConnectorRateLimit; bucket: TokenBucket }>();
  readonly externalWrites: ExternalWriteService;
  /** 远端 MCP 会话（按 Run 懒连接、Run 结束关闭，ADR-0288 §10）。 */
  private readonly mcpSessions: McpSessionPool;
  /** 最近一次读到的发布闸结论（同步路径用）；没读过前带闸的全关。 */
  private closedCache: ReadonlySet<string> = GATED_CONNECTORS;
  /** 所有者自加的远端 MCP（SIGLA-2405）。 */
  readonly customMcp: CustomMcpService;
  /** 自加 MCP 的会话（按 Run 懒连接、Run 结束关闭，同官方 MCP）。 */
  private readonly customSessions: McpSessionPool<CustomMcpSession>;
  /** 本所有者的注册表（内置 + 自加 MCP），按自加 MCP 的库指纹缓存。 */
  private registryCache: { readonly version: string; readonly registry: ToolRegistry } | null =
    null;

  constructor(deps: OwnerConnectorsDeps) {
    this.deps = deps;
    this.customSessions = new McpSessionPool<CustomMcpSession>({
      open: async (manifest) => {
        const runtime = this.customMcp
          .runtimes()
          .find((entry) => entry.manifest.id === manifest.id);
        return runtime === undefined || runtime.planLimited
          ? null
          : this.customMcp.session(runtime, (server) => this.mcpServerChanged(server));
      },
    });
    this.mcpSessions = new McpSessionPool({
      open: async (manifest, connection) => {
        const handle = connectorHttpFor({
          manifest,
          connection,
          env: deps.environment(),
          credentials: this.credentials,
          rateLimiter: await this.bucketFor(manifest.id),
        });
        return handle === null
          ? null
          : new McpSession(manifest, handle.apiBaseUrl, handle.http.fetchLike(), (drift) =>
              deps.catalogDrift(manifest, drift),
            );
      },
    });
    this.externalWrites = new ExternalWriteService({
      db: deps.db,
      approvals: () => externalWriteApprovalPort(deps.approvals()),
      manifestOf: (connectorId) => this.manifestFor(connectorId),
      adapters: [
        calendarWriteAdapter(async (manifest, connection, signal) => {
          const handle = connectorHttpFor({
            manifest,
            connection,
            env: deps.environment(),
            credentials: this.credentials,
            rateLimiter: await this.bucketFor(manifest.id),
          });
          return handle === null
            ? null
            : { ...handle, ...(signal === undefined ? {} : { signal }) };
        }),
        driveWriteAdapter({
          api: async ({ manifest, connection, signal }) => {
            const api = driveApiFor({
              manifest,
              connection,
              env: deps.environment(),
              credentials: this.credentials,
              rateLimiter: await this.bucketFor(manifest.id),
            });
            return api === null ? null : { ...api, ...(signal === undefined ? {} : { signal }) };
          },
          files: () => deps.db().driveFiles,
        }),
        notionWriteAdapter(this.mcpSessions),
        gmailWriteAdapter({
          api: async ({ manifest, connection, signal }) => {
            const api = gmailApiFor({
              manifest,
              connection,
              env: deps.environment(),
              credentials: this.credentials,
              rateLimiter: await this.bucketFor(manifest.id),
            });
            return api === null ? null : { ...api, ...(signal === undefined ? {} : { signal }) };
          },
        }),
        customMcpWriteAdapter({
          runtimeOf: (connectionId) =>
            this.customMcp
              .runtimes()
              .find((runtime) => runtime.connection.connectionId === connectionId),
          sessions: this.customSessions,
        }),
        telegramWriteAdapter({
          api: () => this.telegramApi(),
          chatOf: (connection) => deps.db().connections.externalSubjectOf(connection.connectionId),
          // 被拉黑 / 会话没了：连接转 needs_reauth（所有者重新绑定即恢复）
          onBlocked: (connection) => {
            deps.db().connections.markNeedsReauth(connection.connectionId);
            const chatId = deps.db().connections.externalSubjectOf(connection.connectionId);
            if (chatId !== null) deps.telegramBlocked(chatId);
          },
          // send_message 落到调用它的 bot 的 topic（ADR-0306 §4，SIGLA-2472）：只认本所有者的 Channel 身份那个 chat
          topicOf: (chatId, botId) => {
            const channels = deps.db().channels;
            return channels.identity("telegram") === chatId ? channels.topicOf(botId) : null;
          },
        }),
      ],
      // 通知端口只认结构（`ConnectorApprovalFacts`）：这里按 id 取回核心的完整 `Approval` 再交给 Routine 推送
      onRoutineApproval: async (facts) => {
        const approval = deps.db().approvals.get(facts.id);
        if (approval !== null) await deps.routineApproval(approval);
      },
      autoLimits: deps.autoOwnWriteLimits,
      admitCall: (call) => this.admit(call),
      now: () => new Date(),
    });
    this.credentials = new ConnectionCredentialStore({
      connections: () => deps.db().connections,
      secrets: () => deps.db().connectionSecrets,
      keks: deps.keks,
      ownerId: deps.ownerId,
      now: () => Date.now(),
      onNeedsReauth: () => {
        console.warn(connectorLogLine("connection_needs_reauth", { user_id: deps.ownerId() }));
      },
    });
    this.customMcp = new CustomMcpService({
      db: deps.db,
      credentials: this.credentials,
      config: deps.customMcpConfig,
      maxServers: deps.customMcpMax,
      fetch: (input, init) => deps.environment().fetch(input, init),
      rateLimiter: (connectorId) => this.bucketFor(connectorId),
      ...(deps.customMcpDevLoopbackOrigin === undefined
        ? {}
        : { devLoopbackOrigin: deps.customMcpDevLoopbackOrigin }),
      audit: (stage, detail) => deps.audit(stage, detail),
      stateKey: () => this.stateKey(),
      registrations: {
        get: (key) => deps.db().mcpClients.get(key),
        put: (key, clientId) => deps.db().mcpClients.put(key, clientId),
      },
      now: () => deps.environment().now(),
    });
  }

  /** 加密 `state` 的当前钥匙（官方目录与自加 MCP 的授权共用）。 */
  private async stateKey(): Promise<CryptoKey> {
    const [current] = await this.deps.stateKeys();
    if (current === undefined) throw new Error("connect state key missing");
    return current;
  }

  /** 漂移比对发现自加 server 的清单变了：按 server 24 h 去重后推送所有者（ADR-0293 §4）。推不出去不影响这次调用。 */
  private mcpServerChanged(server: StoredMcpServer): void {
    if (
      !this.deps
        .db()
        .customMcp.claimChangedNotice(server.connectionId, new Date(), MCP_SERVER_CHANGED_DEDUPE_MS)
    ) {
      return;
    }
    void this.deps.notifyMcpServerChanged(server).catch(() => undefined);
  }

  /** 自加 MCP 连接在「连接」页的标题（server 的 host，ADR-0293 §2 只显示 origin）；不是自加 MCP → null。 */
  customTitle(connectorId: string): string | null {
    const manifest = isCustomMcpConnectorIdLike(connectorId)
      ? this.customMcp.manifestOf(connectorId)
      : undefined;
    return manifest === undefined ? null : (manifest.egress[0] ?? manifest.title);
  }

  /** 自加 MCP 有没有启用了的非只读 tool（授予能不能设成 Write）。 */
  customWritable(connectorId: string): boolean {
    if (!isCustomMcpConnectorIdLike(connectorId)) return false;
    return (
      this.customMcp.manifestOf(connectorId)?.tools.some((tool) => tool.facts.effect !== "read") ??
      false
    );
  }

  /** 官方目录或自加 MCP 的清单（自加的含已删除的只读副本：历史卡片、留存换占位要按它找契约）。 */
  manifestFor(connectorId: string): ConnectorManifest | undefined {
    return manifestOf(connectorId) ?? this.customMcp.manifestOf(connectorId);
  }

  /**
   * 本所有者的注册表（ADR-0293 Consequences）：内置包与官方目录 + 每个自加 server 的合成清单（含已删除连接的：授予门已把它们挡在可见集
   * 之外，留着是给历史 tool part 的留存换占位找契约）。自加 MCP 的库指纹不变就复用；合成失败（库被改坏）退回只有内置的注册表并记日志。
   */
  registry(): ToolRegistry {
    const version = this.deps.db().customMcp.version();
    if (this.registryCache?.version === version) return this.registryCache.registry;
    const manifests = this.customMcp.allManifests();
    let registry: ToolRegistry = botToolRegistry();
    if (manifests.length > 0) {
      try {
        registry = createToolRegistry(
          [...BOT_TOOL_REGISTRATIONS, ...manifests],
          BOT_REGISTRY_OPTIONS,
        );
      } catch {
        console.error(
          connectorLogLine("custom_mcp_registry_failed", { user_id: this.deps.ownerId() }),
        );
      }
    }
    this.registryCache = { version, registry };
    return registry;
  }

  /**
   * 对这个所有者关着的 connector（发布闸 / 紧急关停，SIGLA-2402）：现读 KV，顺手刷新同步缓存。tool 暴露、执行、Add 列表、authorize 都按它。
   */
  async closedConnectors(): Promise<ReadonlySet<string>> {
    const closed = closedConnectorsOf(
      await this.deps.releaseGates(),
      CATALOG_MANIFESTS,
      this.deps.ownerId(),
    );
    this.closedCache = closed;
    return closed;
  }

  /** 最近一次读到的结论（同步路径：系统提示、tool 登记）。 */
  closedConnectorsNow(): ReadonlySet<string> {
    return this.closedCache;
  }

  private async isClosed(connectorId: string): Promise<boolean> {
    return (await this.closedConnectors()).has(connectorId);
  }

  private authorization(): ConnectionAuthorizationService {
    const environment = this.deps.environment();
    return new ConnectionAuthorizationService({
      db: this.deps.db,
      credentials: this.credentials,
      manifestOf,
      providerFor: (manifest) => oauthProviderFor(environment, manifest),
      stateKey: () => this.stateKey(),
      maxConnections: this.deps.maxConnections,
      linkAvailable: (manifest) =>
        manifest.id === TELEGRAM_CONNECTOR_ID && this.deps.telegram() !== null,
      now: environment.now,
    });
  }

  /** 平台 bot 的 Bot API 句柄（token 只在它里面）；没配 → null。 */
  private telegramApi(): TelegramBotApi | null {
    const config = this.deps.telegram();
    return config === null ? null : new TelegramBotApi(config, this.deps.environment().fetch);
  }

  private links(): ConnectionLinkService {
    return new ConnectionLinkService({
      db: this.deps.db,
      maxConnections: this.deps.maxConnections,
    });
  }

  /**
   * Google Drive 的「添加文件」Picker 会话（SIGLA-2401）：发票据（所有者会话）/ 页面凭票据领 token（一次）/ 交回选择（一次）。
   */
  private drivePicker(): DrivePickerService {
    const environment = this.deps.environment();
    const google = environment.google;
    const manifest = manifestOf(GOOGLE_DRIVE_CONNECTOR_ID);
    return new DrivePickerService({
      db: this.deps.db,
      picker: () =>
        google?.picker === undefined
          ? null
          : { config: google.picker, scriptUrl: google.endpoints.pickerScriptUrl },
      accessToken: async (connection) => {
        const provider = manifest === undefined ? null : oauthProviderFor(environment, manifest);
        if (provider === null) throw new Error("google drive is not configured");
        return (await this.credentials.credentialsFor(connection, provider.refresher).current())
          .token;
      },
      api: async (connection) =>
        manifest === undefined
          ? null
          : driveApiFor({
              manifest,
              connection,
              env: environment,
              credentials: this.credentials,
              rateLimiter: await this.bucketFor(manifest.id),
            }),
      now: () => new Date(),
    });
  }

  async startDrivePicker(connectionId: string, client: ConnectClient): Promise<StartPickerResult> {
    if (await this.isClosed(GOOGLE_DRIVE_CONNECTOR_ID)) {
      return { ok: false, reason: "connector_unavailable" };
    }
    return this.drivePicker().start(connectionId, client);
  }

  openDrivePicker(ticket: string): Promise<OpenedPicker | null> {
    return this.drivePicker().open(ticket);
  }

  completeDrivePicker(ticket: string, fileIds: readonly string[]): Promise<CompletePickerResult> {
    return this.drivePicker().complete(ticket, fileIds);
  }

  /** `POST /connections/:connectorId/link`（ADR-0295 §7）：建草稿、回 `t.me` 绑定链接。 */
  async startLink(connectorId: string, request: LinkConnectionRequest): Promise<StartLinkResult> {
    const manifest = manifestOf(connectorId);
    if (manifest === undefined || (await this.isClosed(connectorId))) {
      return { ok: false, reason: "connector_unavailable" };
    }
    return this.links().start({
      ownerId: this.deps.ownerId(),
      manifest,
      botUsername: this.deps.telegram()?.username ?? null,
      botIds: request.bots,
      client: request.client,
      nonce: newLinkNonce(),
    });
  }

  /**
   * 平台 bot 收到 `/start <payload>`（webhook 已核 secret token、已解出 nonce）：已绑过的 chat 即写回；新 chat 停在待确认（SIGLA-2380
   * review 第 1 条）。在那个私聊里回一句结论（让点 Start 的人知道下一步）；待确认时不提 Sigla 账号——确认前对方可能不是所有者。
   * 回不回得出去不影响绑定结论。
   */
  async completeTelegramLink(input: {
    readonly nonce: string;
    readonly chatId: string;
    readonly account: string;
  }): Promise<CompleteLinkResult> {
    // 照样消费草稿、不落连接（ADR-0306 §3）：已绑给别的所有者的账号（1:1，发起端看到 `account_taken`）；本所有者已绑着另一个 Telegram
    // 账号（每网一个，发起端看到 `limit`「先解绑原账号」，review S5）
    const refuse = await this.telegramRefusal(input.chatId);
    const result = await this.links().complete({
      connectorId: TELEGRAM_CONNECTOR_ID,
      nonce: input.nonce,
      subject: input.chatId,
      account: input.account,
      ...(refuse === null ? {} : { refuse }),
    });
    if (result.outcome === "reconnected") {
      await this.telegramLanded(input.chatId, result.connectionId);
      return result;
    }
    const reply =
      result.outcome === "failed" && refuse !== null
        ? refusalHint(refuse)
        : result.outcome === "confirming"
          ? "Almost done. Go back to Sigla and confirm this Telegram account to finish connecting."
          : result.outcome === "failed"
            ? "Sigla couldn't connect this chat: you already have the most Telegram connections allowed."
            : "This link has expired or was already used. Open Sigla and connect Telegram again.";
    await this.telegramApi()
      ?.sendMessage(input.chatId, reply)
      .catch(() => undefined);
    return result;
  }

  /**
   * `telegram` 连接落成：先开通 Channel 身份，再发回执。身份已归别的所有者（两步之间被别人抢先，1:1 的竞态兜底）→ 撤回这次绑定、提示先在
   * 原账户解绑。
   */
  private async telegramLanded(chatId: string, connectionId: string): Promise<void> {
    const linked = await this.deps.telegramLinked(chatId);
    if (linked !== "established") {
      await this.disconnect(connectionId, "telegram");
      await this.telegramApi()
        ?.sendMessage(chatId, refusalHint(linked === "taken" ? "account_taken" : "limit"))
        .catch(() => undefined);
      return;
    }
    await this.sendTelegramReceipt(chatId);
  }

  /**
   * 这个 Telegram 账号此刻能不能绑给本所有者（ADR-0306 §3）：已归别的所有者 → `account_taken`；本所有者另有一个没断开的 Telegram 连接
   * （含拉黑停用的 `needs_reauth`）→ `limit`；能 → null。
   */
  private async telegramRefusal(chatId: string): Promise<"account_taken" | "limit" | null> {
    const db = this.deps.db();
    const another = db.connections
      .list()
      .some(
        (connection) =>
          connection.connectorId === TELEGRAM_CONNECTOR_ID &&
          connection.status !== "disconnected" &&
          db.connections.externalSubjectOf(connection.connectionId) !== chatId,
      );
    if (another) return "limit";
    return (await this.deps.telegramAccountFree(chatId)) ? null : "account_taken";
  }

  /**
   * 绑定落成的回执（SIGLA-2380 review 第 1 条）：写明绑到哪个 Sigla 账号（主钱包地址缩写），带「Disconnect」按钮——chat 的主人随时能
   * 在 Telegram 里自己解绑。Channel 身份随这次绑定开通，说明能在这里对话；回执恒带 ADR-0306 §11 三条披露（SIGLA-2475）。
   */
  private async sendTelegramReceipt(chatId: string): Promise<void> {
    const masterAddress = this.deps.db().owner.get()?.masterAddress ?? null;
    await this.telegramApi()
      ?.sendMessage(chatId, telegramLinkReceipt({ masterAddress }), {
        buttons: [
          { text: "Disconnect", callbackData: telegramStopCallbackData(this.deps.ownerId()) },
        ],
      })
      .catch(() => undefined);
  }

  /**
   * 回执上的「Disconnect」（webhook 已核 secret token）：断开绑定在这个 chat 上的连接（同所有者在「连接」页断开）。没有 → null。
   */
  telegramConnectionOf(chatId: string): string | null {
    const connection = this.deps.db().connections.findBySubject(TELEGRAM_CONNECTOR_ID, chatId);
    return connection === null || connection.status === "disconnected"
      ? null
      : connection.connectionId;
  }

  /** 这个 chat 上的 `telegram` 连接转 `needs_reauth`（所有者拉黑了 bot，ADR-0306 §8）；没有 → 不动。 */
  markTelegramNeedsReauth(chatId: string): void {
    const connectionId = this.telegramConnectionOf(chatId);
    if (connectionId !== null) this.deps.db().connections.markNeedsReauth(connectionId);
  }

  /** 应答按钮回调并告诉对方结果。 */
  async replyTelegramStop(
    chatId: string,
    callbackQueryId: string,
    stopped: boolean,
  ): Promise<void> {
    const api = this.telegramApi();
    if (api === null) return;
    await api.answerCallbackQuery(callbackQueryId);
    await api
      .sendMessage(
        chatId,
        stopped
          ? "Disconnected from Sigla. Your bots can no longer message you here."
          : "This chat isn't connected to Sigla.",
      )
      .catch(() => undefined);
  }

  /** Add 段：发布闸关着的 connector 不出现（ADR-0291 §3.6：不给点不了的「即将推出」）。 */
  async catalog(): Promise<ConnectorCatalogEntryView[]> {
    const closed = await this.closedConnectors();
    return this.authorization().catalog(
      CATALOG_MANIFESTS.filter((manifest) => !closed.has(manifest.id)),
    );
  }

  async start(
    connectorId: string,
    request: AuthorizeConnectionRequest,
    redirectUri: string,
    returnOrigin: string | null,
  ): Promise<StartAuthorizationResult> {
    // 自加 MCP 的重新授权（SIGLA-2406）：只认已有的 OAuth server，走自己的发现与暂存
    if (isCustomMcpConnectorIdLike(connectorId)) {
      const connectionId = request.connection;
      if (connectionId === undefined) return { ok: false, reason: "connector_unavailable" };
      const server = this.deps.db().customMcp.get(connectionId);
      if (server === null || `mcp_${server.slug}` !== connectorId) {
        return { ok: false, reason: "connection_not_found" };
      }
      const result = await this.customMcp.startOAuth({
        ownerId: this.deps.ownerId(),
        target: { connectionId },
        client: request.client,
        redirectUri,
        returnOrigin,
      });
      if (result.ok) return result;
      return {
        ok: false,
        reason:
          result.error === "connection_not_found"
            ? "connection_not_found"
            : "connector_unavailable",
      };
    }
    // 闸关：同「本环境没有这个 connector」（路由回 404）
    if (await this.isClosed(connectorId)) return { ok: false, reason: "connector_unavailable" };
    return this.authorization().start({
      ownerId: this.deps.ownerId(),
      connectorId,
      botIds: request.connection === undefined ? request.bots : [],
      client: request.client,
      redirectUri,
      connectionId: request.connection ?? null,
      returnOrigin,
    });
  }

  /** 新加 OAuth 自加 MCP 的授权（SIGLA-2406）：发现授权服务器、建草稿（之后探测 / 复核 / 保存带完成码）。 */
  startCustomMcpAuthorization(
    request: CustomMcpAuthorizeRequest,
    redirectUri: string,
    returnOrigin: string | null,
  ): Promise<
    | { readonly ok: true; readonly view: AuthorizeConnectionView }
    | { readonly ok: false; readonly error: CustomMcpAuthorizeFailure; readonly max?: number }
  > {
    return this.customMcp.startOAuth({
      ownerId: this.deps.ownerId(),
      target: { url: request.url },
      client: request.client,
      redirectUri,
      returnOrigin,
    });
  }

  complete(input: {
    readonly state: ConnectOAuthState;
    readonly code: string | undefined;
    readonly error: string | undefined;
    readonly iss: string | undefined;
  }): Promise<CompleteAuthorizationResult> {
    if (
      input.state.connectorId === CUSTOM_MCP_OAUTH_DRAFT_CONNECTOR ||
      isCustomMcpConnectorIdLike(input.state.connectorId)
    ) {
      return this.customMcp.completeOAuth(input);
    }
    return this.authorization().complete({ ownerId: this.deps.ownerId(), ...input });
  }

  /**
   * 开写的增量授权（ADR-0290 §4）：对这个连接加要写 scope、回调拿到后把这个 bot 的授予落为 `write`。复用新建 / 重新授权的草稿与回调。
   */
  async startGrantUpgrade(input: {
    readonly connection: Connection;
    readonly botId: string;
    readonly client: ConnectClient;
    readonly redirectUri: string;
    readonly returnOrigin: string | null;
  }): Promise<StartAuthorizationResult> {
    if (await this.isClosed(input.connection.connectorId)) {
      return { ok: false, reason: "connector_unavailable" };
    }
    return this.authorization().start({
      ownerId: this.deps.ownerId(),
      connectorId: input.connection.connectorId,
      botIds: [],
      client: input.client,
      redirectUri: input.redirectUri,
      connectionId: input.connection.connectionId,
      returnOrigin: input.client === "web" ? input.returnOrigin : null,
      grantBotId: input.botId,
    });
  }

  draft(draftId: string): ConnectionDraftView | null {
    return this.authorization().draftView(draftId);
  }

  review(draftId: string, code: string): Promise<ConnectionDraftView | null> {
    return this.authorization().review(draftId, code);
  }

  async confirm(
    draftId: string,
    code: string,
    alias: string | undefined,
  ): Promise<ConfirmConnectionResult> {
    const draft = this.deps.db().connectionDrafts.get(draftId);
    // 新加 OAuth 自加 MCP 的草稿只能经「探测 → 复核 → 保存」落成（SIGLA-2406），不走别名确认
    if (draft?.connectorId === CUSTOM_MCP_OAUTH_DRAFT_CONNECTOR) {
      return { ok: false, reason: "not_found" };
    }
    // 点 Start 之后、确认之前这个账号被别的所有者绑走了（1:1）/ 本所有者另绑了一个 Telegram 账号（每网一个）→ 草稿判失败，不落连接
    if (draft?.connectorId === TELEGRAM_CONNECTOR_ID && draft.status === "confirming") {
      const subject = this.deps.db().connectionDrafts.heldForCleanup(draftId)?.externalSubject;
      const refuse = subject === undefined ? null : await this.telegramRefusal(subject);
      if (subject !== undefined && refuse !== null) {
        this.deps.db().connectionDrafts.settle(draftId, { status: "failed", failure: refuse });
        await this.telegramApi()
          ?.sendMessage(subject, refusalHint(refuse))
          .catch(() => undefined);
        const view = this.authorization().draftView(draftId);
        return view === null ? { ok: false, reason: "not_found" } : { ok: true, view };
      }
    }
    const result = await this.authorization().confirm(draftId, code, alias);
    // Telegram 新 chat 经所有者确认落成：回执写明绑到哪个 Sigla 账号（SIGLA-2380 review 第 1 条）
    if (
      result.ok &&
      result.view.status === "active" &&
      result.view.connectorId === TELEGRAM_CONNECTOR_ID
    ) {
      const chatId =
        result.view.connectionId === null
          ? null
          : this.deps.db().connections.externalSubjectOf(result.view.connectionId);
      if (chatId !== null && result.view.connectionId !== null) {
        await this.telegramLanded(chatId, result.view.connectionId);
      }
    }
    return result;
  }

  cancel(draftId: string): Promise<boolean> {
    return this.authorization().cancel(draftId);
  }

  /**
   * 断开（ADR-0289 §7 / ADR-0295 §8）：先在一个事务里删密封凭据（即刻生效）、撤所有 bot 的授予、转 `disconnected`；随后尽力请厂商撤销
   *（用断开前读出的那份密封凭据），失败不回滚、不重试、不告诉所有者，只记审计。HL 不可断开。
   */
  async disconnect(connectionId: string, client: string): Promise<DisconnectResult> {
    const db = this.deps.db();
    const connection = db.connections.get(connectionId);
    if (connection === null || connection.status === "disconnected") {
      return { ok: false, reason: "connection_not_found" };
    }
    if (isBuiltinConnection(connection)) return { ok: false, reason: "builtin" };
    const stored = db.connectionSecrets.get(connectionId);
    const subject =
      connection.connectorId === TELEGRAM_CONNECTOR_ID
        ? db.connections.externalSubjectOf(connectionId)
        : null;
    const botIds = db.connections.disconnect(connectionId);
    await this.mcpSessions.dropConnection(connectionId);
    await this.customSessions.dropConnection(connectionId);
    // 同一事务里标上的待换占位条数（ADR-0299 §3：审计记清除的 tool part 数；换占位紧随其后由 BotOwner 做）
    const clearedParts = db.connectorCalls.countPendingFor(connectionId);
    const manifest = manifestOf(connection.connectorId);
    const provider =
      manifest === undefined ? null : oauthProviderFor(this.deps.environment(), manifest);
    const revoke =
      stored === null || provider === null
        ? "skipped"
        : (await this.credentials.revokeSealed(connectionId, stored.sealed, provider))
          ? "revoked"
          : "failed";
    this.deps.audit("connection_disconnected", {
      connectionId,
      connector: connection.connectorId,
      bots: botIds.length,
      revoke,
      client,
      clearedParts,
    });
    // Telegram：连接与 Channel 身份同一次解绑（ADR-0306 §12）；回执按钮那条路由按钮应答自己说「已断开」
    if (subject !== null) await this.deps.telegramUnlinked(subject, client !== "telegram");
    if (revoke === "failed") {
      this.deps.audit("connection_revoke_failed", {
        connectionId,
        connector: connection.connectorId,
      });
    }
    return { ok: true, botIds };
  }

  /** 对外写 tool（SIGLA-2394）：建确认卡；自有写 `auto_own` 过了闸第 4 条的当场执行（SIGLA-2395）。 */
  async requestWrite(
    request: Omit<Parameters<ExternalWriteService["request"]>[0], "manifest">,
  ): Promise<ExternalWriteRequestResult> {
    const registration = this.registry().registration(request.name);
    if (registration === undefined || !("kind" in registration)) {
      throw new Error(`"${request.name}" is not a connector tool`);
    }
    // 发布闸关着（暴露那一步已挡，这里兜住暴露之后才关的那一刻）：不建卡
    if (await this.isClosed(registration.id)) {
      const { output, errorCode, reauthConnectionId } = closedFailure(registration.title);
      return { output, errorCode, reauthConnectionId };
    }
    // 自加 MCP 超出档位停用中（ADR-0298 §5）：不建卡
    const paused = this.customPaused(registration.id);
    if (paused !== null) return { ...paused, reauthConnectionId: null };
    const result = await this.externalWrites.request({ ...request, manifest: registration });
    await this.noticeReauth(request.source, result.reauthConnectionId, registration.title);
    return result;
  }

  isExternalWriteTool(name: string): boolean {
    return isExternalWriteTool(name);
  }

  /** 批准后执行（审批执行表）。建卡后闸被关上（紧急关停）：什么都不发。 */
  async executeWrite(
    approval: Approval,
    original?: ExternalWriteIntent,
  ): Promise<{ readonly ok: boolean; readonly result: ExternalWriteResult }> {
    const registration = this.registry().registration(approval.action);
    if (
      registration !== undefined &&
      "kind" in registration &&
      (await this.isClosed(registration.id))
    ) {
      return {
        ok: false,
        result: {
          ok: false,
          error: "connector_unavailable",
          message: `Nothing was sent or changed: ${registration.title} is not available right now.`,
        },
      };
    }
    return this.externalWrites.execute(approval, original);
  }

  isServiceTool(name: string): boolean {
    const registration = this.registry().registration(name);
    return (
      registration !== undefined &&
      "kind" in registration &&
      (registration.kind === "service" || registration.kind === "mcp")
    );
  }

  async runTool(request: {
    readonly botId: string;
    readonly name: string;
    readonly input: unknown;
    readonly source: RunSource;
    readonly toolCallId: string;
    /** 所在的 Run（远端 MCP 会话按 Run 复用）；补不出为 null。 */
    readonly runId?: string | null;
    readonly signal?: AbortSignal;
    /** 自加 MCP 的参数闸要的上下文（ADR-0293 §6）；其余 connector 不读。缺省按污染、无出处（fail-closed）。 */
    readonly taintSources?: readonly TaintSource[];
    /** 自加 MCP 参数闸转确认卡时带上的在场 skill（ADR-0307 §6.3）。 */
    readonly skillsInContext?: readonly SkillInContext[];
    readonly provenance?: ContentProvenance;
    readonly presetModel?: boolean;
  }): Promise<ServiceToolResult> {
    if (isCustomMcpToolName(request.name)) return this.runCustomMcpTool(request);
    const registration = botToolRegistry().registration(request.name);
    if (registration === undefined || !("kind" in registration)) {
      throw new Error(`"${request.name}" is not a connector tool`);
    }
    if (await this.isClosed(registration.id)) return closedFailure(registration.title);
    const result = await runServiceConnectorTool({
      name: request.name,
      input: request.input,
      admit: (call) =>
        this.admit({ ...call, botId: request.botId, toolCallId: request.toolCallId }),
      manifest: registration,
      botId: request.botId,
      db: this.deps.db(),
      env: this.deps.environment(),
      credentials: this.credentials,
      rateLimiter: await this.bucketFor(registration.id),
      mcpSessions: this.mcpSessions,
      runId: request.runId ?? null,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
    await this.noticeReauth(request.source, result.reauthConnectionId, registration.title);
    return result;
  }

  /**
   * 日程临近条件的读（ADR-0297 §2，SIGLA-2403）：经连接的 `ConnectorHttp`（凭据刷新 / 令牌桶 / 出网白名单照旧），不经模型、不经 `admit`
   *（条件拉取不计入每日调用上限，ADR-0298 §2）、不进留存出处账（结果不落任何 tool part）。本环境没配 Google → 抛错（检查失败）。
   */
  async conditionCalendarEvents(
    connection: Connection,
    input: { readonly calendarId: string; readonly timeMin: string; readonly timeMax: string },
  ): Promise<{
    readonly timeZone: string | null;
    readonly events: readonly CalendarEventReading[];
  }> {
    const manifest = manifestOf(connection.connectorId);
    if (manifest === undefined) throw new Error(`unknown connector ${connection.connectorId}`);
    const handle = connectorHttpFor({
      manifest,
      connection,
      env: this.deps.environment(),
      credentials: this.credentials,
      rateLimiter: await this.bucketFor(manifest.id),
    });
    if (handle === null) throw new Error(`${manifest.id} is not configured in this environment`);
    return readUpcomingEvents(handle, input);
  }

  /**
   * 收到邮件条件的读（ADR-0297 §2 / §4，SIGLA-2404）：Gmail 增量经连接的 `ConnectorHttp`，不经模型、不经 `admit`、不进留存出处账。
   * 本环境没配 Google → 抛错（检查失败）。
   */
  async conditionMailboxDelta(
    connection: Connection,
    input: { readonly startHistoryId: string | null; readonly checkedAt: string },
  ): Promise<MailboxReading> {
    const manifest = manifestOf(connection.connectorId);
    if (manifest === undefined) throw new Error(`unknown connector ${connection.connectorId}`);
    const api = gmailApiFor({
      manifest,
      connection,
      env: this.deps.environment(),
      credentials: this.credentials,
      rateLimiter: await this.bucketFor(manifest.id),
    });
    if (api === null) throw new Error(`${manifest.id} is not configured in this environment`);
    return readMailboxDelta(api, input);
  }

  /** 条件检查撞上待重新授权的连接：推送所有者（与 Routine 里 tool 撞上同一个去重窗口，ADR-0289 §7）。 */
  async noticeConditionReauth(connection: Connection): Promise<void> {
    await this.noticeReauth(
      "routine",
      connection.connectionId,
      connectorTitleOf(connection.connectorId),
    );
  }

  /** Run 结束：关掉它开的远端 MCP 会话。 */
  async endRun(runId: string): Promise<void> {
    await Promise.all([this.mcpSessions.endRun(runId), this.customSessions.endRun(runId)]);
  }

  /** 自加 MCP 的 server 超出档位停用中：回给模型的失败（`connection_unavailable`，原因 `plan_limit`）；不是 / 没停用 → null。 */
  private customPaused(
    connectorId: string,
  ): { readonly output: unknown; readonly errorCode: string } | null {
    const runtime = this.customMcp.runtimes().find((entry) => entry.manifest.id === connectorId);
    if (runtime === undefined || !runtime.planLimited) return null;
    return {
      output: {
        error: "connection_unavailable",
        reason: "plan_limit",
        message: `the MCP server ${runtime.server.origin} is paused because the owner's plan allows fewer custom MCP servers; tell the owner they can upgrade or choose which servers to keep on the Connections page`,
      },
      errorCode: "connection_unavailable",
    };
  }

  /**
   * 自加 MCP 的只读 tool（ADR-0293 §5 / §6，SIGLA-2405）：超出档位 → `plan_limit`；参数闸拦下（本 Run 污染且参数里有来路不明的 URL）
   * → 走对外写管线建 `mcp.write` 卡（`tainted_mcp_args`）；否则调用，结果整段 (c) 并记 `mcp` 来源。自有写 / 发出由调用方走 `requestWrite`。
   */
  private async runCustomMcpTool(
    request: Parameters<OwnerConnectors["runTool"]>[0],
  ): Promise<ServiceToolResult> {
    const registry = this.registry();
    const registration = registry.registration(request.name);
    const unavailable = (message: string): ServiceToolResult => ({
      output: { error: "connector_unavailable", message },
      errorCode: "connector_unavailable",
      taintSources: [],
      reauthConnectionId: null,
    });
    if (registration === undefined || !("kind" in registration)) {
      return unavailable("this MCP tool is no longer enabled");
    }
    const paused = this.customPaused(registration.id);
    if (paused !== null) return { ...paused, taintSources: [], reauthConnectionId: null };
    const runtime = this.customMcp
      .runtimes()
      .find((entry) => entry.manifest.id === registration.id);
    const tool = runtime?.tools.find((entry) => entry.name === request.name && entry.enabled);
    if (runtime === undefined || tool === undefined) {
      return unavailable("this MCP tool is no longer enabled");
    }
    const db = this.deps.db();
    const choice = chooseConnection(db, request.botId, registration.id, request.input);
    if (choice.kind !== "chosen") {
      return {
        output: {
          error: "connection_unavailable",
          message: `no ${registration.title} connection is available to this bot`,
        },
        errorCode: "connection_unavailable",
        taintSources: [],
        reauthConnectionId: null,
      };
    }
    const parsed = parseCustomMcpArgs(withoutConnectionField(request.input));
    if (!parsed.ok) {
      return {
        output: { error: "invalid_input", message: parsed.message },
        errorCode: "invalid_input",
        taintSources: [],
        reauthConnectionId: null,
      };
    }
    const taintSources = request.taintSources ?? [];
    const provenance = request.provenance ?? { ownerTexts: [], toolTexts: [] };
    // 补不出上下文（没给来源）按污染算：参数闸宁严
    const tainted = request.taintSources === undefined || taintsContext(taintSources);
    if (mcpArgsGate({ tainted, args: parsed.args, provenance }).decision === "needs_approval") {
      const written = await this.externalWrites.request({
        botId: request.botId,
        name: request.name,
        input: request.input,
        manifest: registration,
        runId: request.runId ?? null,
        source: request.source,
        toolCallId: request.toolCallId,
        taintSources,
        skillsInContext: request.skillsInContext ?? [],
        presetModel: request.presetModel ?? false,
        provenance,
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      });
      return { ...written, taintSources: [] };
    }
    if (
      !(await this.admit({
        botId: request.botId,
        toolCallId: request.toolCallId,
        connectorId: registration.id,
        connectionId: choice.connection.connectionId,
        tool: request.name,
      }))
    ) {
      return {
        output: {
          error: "connector_daily_limit",
          message: `the daily limit for ${registration.title} calls has been reached; tell the owner it resets at 00:00 UTC and do not retry today`,
        },
        errorCode: "connector_daily_limit",
        taintSources: [],
        reauthConnectionId: null,
      };
    }
    const runtimeNow: CustomMcpRuntime = runtime;
    try {
      return await this.customSessions.with(
        { runId: request.runId ?? null, manifest: registration, connection: choice.connection },
        (session) =>
          runCustomMcpRead({
            runtime: runtimeNow,
            remoteName: tool.remoteName,
            toolName: request.name,
            args: parsed.args,
            session,
            now: () => this.deps.environment().now(),
            ...(request.signal === undefined ? {} : { signal: request.signal }),
          }),
      );
    } catch {
      return unavailable(`${registration.title} could not be reached; try again later`);
    }
  }

  /**
   * 一次 connector 调用放不放行、放行即记出处（SIGLA-2398）：每所有者每 connector 每 UTC 日调用上限（ADR-0298 §2，到上限回 false 并记一条
   * 运营日志）；放行的调用记进留存出处账（ADR-0299 §2 §3：过期水位、断开即清都按它找 tool part）。条件触发器的拉取不经这里、不计数。
   */
  private async admit(call: {
    readonly botId: string;
    readonly toolCallId: string;
    readonly connectorId: string;
    readonly connectionId: string;
    readonly tool: string;
  }): Promise<boolean> {
    const limit = (await this.deps.retentionConfig()).dailyCallsOf(call.connectorId);
    const db = this.deps.db();
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (db.connectorCalls.countSince(call.connectorId, dayStart) >= limit) {
      console.warn(
        connectorLogLine("connector_daily_limit", {
          user_id: this.deps.ownerId(),
          connector: call.connectorId,
          tool: call.tool,
        }),
      );
      return false;
    }
    db.connectorCalls.record(call);
    return true;
  }

  /** Routine 里撞上待重新授权的连接：tool 调用照常失败、Run 继续；给所有者推一次（同一连接 24 h 内只推一次，ADR-0289 §7）。 */
  private async noticeReauth(
    source: RunSource,
    connectionId: string | null,
    title: string,
  ): Promise<void> {
    if (source !== "routine" || connectionId === null) return;
    const db = this.deps.db();
    const connection = db.connections.get(connectionId);
    if (
      connection !== null &&
      db.connections.claimReauthNotice(connection.connectionId, new Date(), REAUTH_NOTICE_WINDOW_MS)
    ) {
      await this.deps.notifyNeedsReauth(connection, title).catch(() => undefined);
    }
  }

  private async bucketFor(connectorId: string): Promise<TokenBucket> {
    const limit = await this.deps.rateLimit();
    const current = this.buckets.get(connectorId);
    if (
      current !== undefined &&
      current.limit.burst === limit.burst &&
      current.limit.perMinute === limit.perMinute
    ) {
      return current.bucket;
    }
    const bucket = new TokenBucket({ ...limit, now: () => Date.now() });
    this.buckets.set(connectorId, { limit, bucket });
    return bucket;
  }
}
