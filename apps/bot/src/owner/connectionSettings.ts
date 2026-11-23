import {
  connectionDraftFrameOf,
  connectorLogLine,
  driveFileKindOf,
  GOOGLE_DRIVE_CONNECTOR_ID,
  grantChanged,
  isBuiltinConnection,
  toConnectionsView,
  type CompleteAuthorizationResult,
  type CompleteLinkResult,
  type ConnectClient,
  type ConnectionGrantChange,
  type ConnectionsView,
  type ConnectionView,
  type ConnectOAuthState,
  type CustomMcpServersView,
  type GrantLevel,
  type GrantNeedsAuthorizationView,
  type WriteMode,
} from "@sigla/connectors/server";

import {
  botConnectorGrants,
  connectorNoTraining,
  connectorTitle,
  connectorWritable,
} from "./botConnections";
import type { OwnerIdentity, OwnerKernel } from "./kernel/OwnerKernel";
import { connectionWriteAuthorized } from "./ownerConnectors";

export type SetConnectionGrantResult =
  | { readonly kind: "updated"; readonly connection: ConnectionView }
  | { readonly kind: "needs_authorization"; readonly view: GrantNeedsAuthorizationView }
  | "connection_not_found"
  | "bot_not_found"
  | "level_unavailable"
  | "origin_not_allowed";

/**
 * 连接与授予的跨 context 编排（ADR-0290 / ADR-0295 / ADR-0299）：连接用例在 `OwnerConnectors`，这里补上核心那一半——授予变了卸已加载的
 * tool、断开即清内容、推连接帧给在连的客户端、组装「连接」页视图（模型接入决定不训练提示）。
 */
export class ConnectionSettings {
  private readonly k: OwnerKernel;

  constructor(k: OwnerKernel) {
    this.k = k;
  }

  /** 提议升连接授予的批准与执行（SIGLA-2396）。 */
  grantDeps() {
    return { db: () => this.k.db, writeAuthorized: connectionWriteAuthorized };
  }

  view(): ConnectionsView {
    const { db, connectors, modelAccess } = this.k;
    return toConnectionsView({
      connections: db.connections.list(),
      grants: db.connections.grants(),
      botIds: db.bots.list().map((bot) => bot.botId),
      titleOf: (connectorId) => connectors.customTitle(connectorId) ?? connectorTitle(connectorId),
      writableOf: (connectorId) =>
        connectorWritable(connectorId) || connectors.customWritable(connectorId),
      writeAuthorizedOf: connectionWriteAuthorized,
      // 授予行提示（ADR-0299 §5 第 4 条）：只看所有者自带 key 的对话模型；托管会按 bot 自动改走不训练的路由
      filesOf: (connection) =>
        connection.connectorId === GOOGLE_DRIVE_CONNECTOR_ID
          ? db.driveFiles.list(connection.connectionId).map((file) => ({
              fileId: file.fileId,
              name: file.name,
              kind: driveFileKindOf(file.mimeType),
              source: file.source,
              shared: file.shared,
            }))
          : null,
      needsNoTrainingModelOf: (connectorId) =>
        connectorNoTraining(connectorId) &&
        modelAccess.mode() === "byok" &&
        !modelAccess.slotNoTraining("chat", true),
    });
  }

  /**
   * 设某个 bot 对某个连接的授予（ADR-0290 §3），下一次模型调用即生效（可见集与系统提示逐次现读）。HL 不需要补授权，升降都直接落；降级即刻
   * 移出已加载集里超出新级别的 tool。
   */
  async setGrant(
    identity: OwnerIdentity,
    connectionId: string,
    botId: string,
    request: {
      readonly level: GrantLevel;
      readonly writeMode?: WriteMode | undefined;
      readonly client?: ConnectClient | undefined;
    },
    /** 增量授权的回调地址与 web 发起端的 origin（已核过白名单）。 */
    handoff: { readonly redirectUri: string; readonly returnOrigin: string | null },
  ): Promise<SetConnectionGrantResult> {
    const { db, connectors } = this.k;
    const { level } = request;
    const connection = db.connections.get(connectionId);
    if (connection === null || connection.status === "disconnected") return "connection_not_found";
    if (db.bots.get(botId) === null) return "bot_not_found";
    if (
      level === "write" &&
      !connectorWritable(connection.connectorId) &&
      !connectors.customWritable(connection.connectorId)
    ) {
      return "level_unavailable";
    }
    // 设成 Write 而连接缺写 scope（ADR-0290 §4）：同一个操作里发起增量授权，回调成功才落 write；取消 / 失败保持原级别。授予已是 Write 而
    // scope 后来丢了（Reconnect 只要读 scope、对方收回）同样走这条——Grant permission 卡就靠它补授权（SIGLA-2396 核对：原先已是 Write 就
    // 当场回「已更新」，卡显示 granted 却没发起授权）。
    if (level === "write" && !connectionWriteAuthorized(connection)) {
      const client = request.client ?? identity.client;
      if (client === "web" && handoff.returnOrigin === null) return "origin_not_allowed";
      const started = await connectors.startGrantUpgrade({
        connection,
        botId,
        client,
        redirectUri: handoff.redirectUri,
        returnOrigin: handoff.returnOrigin,
      });
      if (!started.ok) {
        return started.reason === "bot_not_found" ? "bot_not_found" : "connection_not_found";
      }
      return { kind: "needs_authorization", view: started.view };
    }
    const writeMode =
      request.writeMode === undefined || isBuiltinConnection(connection)
        ? undefined
        : request.writeMode;
    const before = db.connections.grantOf(connectionId, botId);
    db.connections.setGrants([
      {
        connectionId,
        botId,
        level,
        // 确认方式只对非 HL 的 write 有意义（ADR-0290 §3）
        ...(writeMode === undefined ? {} : { writeMode }),
      },
    ]);
    // 授予变更记审计（ADR-0299 §6，SIGLA-2398）：级别或确认方式变了才记，从设置改的不挂审批
    const after = db.connections.grantOf(connectionId, botId);
    const change: ConnectionGrantChange = {
      connectionId,
      connector: connection.connectorId,
      botId,
      from: before?.level ?? "off",
      to: after?.level ?? "off",
      writeModeFrom: before?.writeMode ?? "ask",
      writeMode: after?.writeMode ?? "ask",
      via: "settings",
      client: identity.client,
    };
    if (grantChanged(change)) {
      db.audit.append({
        botId: null,
        approvalId: null,
        stage: "connection_grant_changed",
        detail: { ...change },
      });
    }
    this.unloadUngrantedTools(botId);
    const view = this.find(connectionId);
    return view === undefined ? "connection_not_found" : { kind: "updated", connection: view };
  }

  /** 改别名（ADR-0295 §4）：HL 不可改名；同 connector 内重名 → `alias_taken`。 */
  rename(
    connectionId: string,
    alias: string,
  ): ConnectionView | "connection_not_found" | "builtin" | "alias_taken" {
    const { db } = this.k;
    const connection = db.connections.get(connectionId);
    if (connection === null || connection.status === "disconnected") return "connection_not_found";
    if (isBuiltinConnection(connection)) return "builtin";
    if (!db.connections.rename(connectionId, alias)) return "alias_taken";
    return this.find(connectionId) ?? "connection_not_found";
  }

  /** 把一个文件移出 bot 的视野（SIGLA-2401，Drive 上的文件不动）。 */
  removeDriveFile(connectionId: string, fileId: string): boolean {
    const { db } = this.k;
    const connection = db.connections.get(connectionId);
    if (connection === null || connection.connectorId !== GOOGLE_DRIVE_CONNECTOR_ID) return false;
    const removed = db.driveFiles.remove(connectionId, fileId);
    if (removed) this.pushConnectionsChanged();
    return removed;
  }

  /**
   * 断开（ADR-0289 §7 / ADR-0295 §8）：删密封凭据、撤所有 bot 的授予（逐个移出已加载的 tool）、尽力请厂商撤销（失败只记审计）。HL →
   * `builtin`（不可断开）。断开即推一帧让其他端刷新列表。
   */
  async disconnect(
    connectionId: string,
    by: ConnectClient | "telegram",
  ): Promise<"disconnected" | "connection_not_found" | "builtin"> {
    const { k } = this;
    const result = await k.connectors.disconnect(connectionId, by);
    if (!result.ok) return result.reason;
    // 断开即清（ADR-0299 §3）：断开事务里标上的 tool part 紧接着换占位；中途被驱逐的由日常节拍接着做
    await k.retention.clearPending().catch(() => {
      console.error(connectorLogLine("connector_content_clear_failed", { user_id: k.ownerId() }));
    });
    for (const botId of result.botIds) this.unloadUngrantedTools(botId);
    this.pushConnectionsChanged();
    return "disconnected";
  }

  /** 自加 MCP 的已用 / 上限与每个 server 的状态（超出档位、待复核、所有者选的保留）。 */
  customMcpServers(): CustomMcpServersView {
    const service = this.k.connectors.customMcp;
    const quota = service.quota();
    const limited = service.planLimited();
    return {
      used: quota.used,
      max: quota.max,
      servers: service.runtimes().map((runtime) => ({
        connectionId: runtime.server.connectionId,
        slug: runtime.server.slug,
        origin: runtime.server.origin,
        status: runtime.server.status,
        planLimited: limited.has(runtime.server.connectionId),
        keep: runtime.server.keep,
        createdAt: runtime.server.createdAt,
      })),
    };
  }

  /** 自加 MCP 的清单 / 叠加层变了：各 bot 已加载集里不再有的 tool 移出，推一帧连接列表。 */
  customMcpChanged(): void {
    for (const bot of this.k.db.bots.list()) this.unloadUngrantedTools(bot.botId);
    this.pushConnectionsChanged();
  }

  /**
   * 公开回调 `/connect/callback`（ADR-0289 §4 第 3 步）：Worker 已解开加密 `state` 并按其中的所有者路由到这里，身份由 `state` 的 AEAD 与
   * 草稿的一次性 nonce 共同保证。新外部账号停在待确认，不推草稿帧以外的任何东西。
   */
  async completeAuthorization(input: {
    readonly state: ConnectOAuthState;
    readonly code: string | undefined;
    readonly error: string | undefined;
    readonly iss: string | undefined;
  }): Promise<CompleteAuthorizationResult> {
    const result = await this.k.connectors.complete(input);
    if (result.outcome !== "rejected") this.pushConnectionDraft(input.state.draftId);
    // 自加 MCP 重新授权（SIGLA-2406）：授权服务器若换了，server 转待复核，各 bot 的已加载集与连接列表跟着刷新
    if (result.outcome === "connected" && input.state.connectorId.startsWith("mcp_")) {
      this.customMcpChanged();
    }
    return result;
  }

  /** Telegram 账号绑定的 `/start <payload>`（SIGLA-2400）：身份由草稿的一次性 nonce 保证；有结论即推草稿帧。 */
  async completeTelegramLink(input: {
    readonly ownerId: string;
    readonly nonce: string;
    readonly chatId: string;
    readonly account: string;
  }): Promise<CompleteLinkResult["outcome"]> {
    const result = await this.k.connectors.completeTelegramLink(input);
    if (result.outcome !== "rejected") this.pushConnectionDraft(result.draftId);
    return result.outcome;
  }

  /** 绑定回执上的「Disconnect」（SIGLA-2380）：只断开绑定在这个 chat 上的连接（同「连接」页断开），再回 Telegram 一句。 */
  async stopTelegramLink(input: {
    readonly chatId: string;
    readonly callbackQueryId: string;
  }): Promise<"disconnected" | "not_connected"> {
    const { connectors } = this.k;
    const connectionId = connectors.telegramConnectionOf(input.chatId);
    const outcome =
      connectionId !== null && (await this.disconnect(connectionId, "telegram")) === "disconnected"
        ? "disconnected"
        : "not_connected";
    await connectors.replyTelegramStop(
      input.chatId,
      input.callbackQueryId,
      outcome === "disconnected",
    );
    return outcome;
  }

  /**
   * 所有者状态推送：草稿有了结论（ADR-0295 §6，SIGLA-2392）。连接属于所有者、不分 bot，发给全部在连、会话有效的线程连接；帧只带草稿 id，
   * 客户端据此立即重查草稿与连接列表。没人在连就算了，发起端还有轮询兜底。
   */
  pushConnectionDraft(draftId: string): void {
    this.k.threads.broadcast(JSON.stringify(connectionDraftFrameOf(draftId)));
  }

  /**
   * 连接变了：其他端刷新列表。复用草稿帧（客户端收到即重查在等的草稿、刷新连接列表与目录），帧里的草稿 id 是一次性随机值，不对应任何
   * 草稿，只起「所有者的连接变了」的作用。
   */
  pushConnectionsChanged(): void {
    this.pushConnectionDraft(crypto.randomUUID());
  }

  /** 授予下调时把已加载集里超出新授予的 tool 立即移出，逐个写审计（ADR-0294 §6）。断开连接走同一处。 */
  private unloadUngrantedTools(botId: string): void {
    const { db, connectors } = this.k;
    const removed = connectors
      .registry()
      .ungrantedTools(
        db.loadedTools.list(botId),
        botConnectorGrants(db, botId, { closed: connectors.closedConnectorsNow() }),
      );
    if (removed.length === 0) return;
    db.loadedTools.apply(botId, { add: [], remove: removed });
    for (const tool of removed) {
      db.audit.append({
        botId,
        approvalId: null,
        stage: "tool_unloaded",
        detail: { tool, reason: "grant_reduced" },
      });
    }
  }

  private find(connectionId: string): ConnectionView | undefined {
    return this.view().connections.find((candidate) => candidate.connectionId === connectionId);
  }
}
