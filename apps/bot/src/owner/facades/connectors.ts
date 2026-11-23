import { RpcTarget } from "cloudflare:workers";

import type {
  AuthorizeConnectionRequest,
  AuthorizeConnectionView,
  CompleteAuthorizationResult,
  CompleteLinkResult,
  CompletePickerResult,
  ConfirmConnectionRequest,
  ConfirmConnectionResult,
  ConnectClient,
  ConnectionDraftView,
  ConnectionView,
  ConnectOAuthState,
  ConnectorCatalogEntryView,
  ConnectorProxyResponse,
  CustomMcpAuthorizeFailure,
  CustomMcpAuthorizeRequest,
  CustomMcpOverlayRequest,
  CustomMcpProbeRequest,
  CustomMcpProbeView,
  CustomMcpRefreezeRequest,
  CustomMcpRefreshView,
  CustomMcpResult,
  CustomMcpSaveRequest,
  CustomMcpServersView,
  CustomMcpServerView,
  GrantLevel,
  LinkConnectionRequest,
  OpenedPicker,
  StartAuthorizationResult,
  StartLinkResult,
  StartPickerResult,
  WriteMode,
} from "@sigla/connectors/server";

import type { SetConnectionGrantResult } from "../connectionSettings";
import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";

/**
 * 外部服务连接（connectors，SIG-143）：「连接」页、授予、OAuth / 账号绑定 / Drive Picker 的公开回调、所有者自加 MCP、云电脑连接代理。
 * 公开回调不走会话：身份由回调里的所有者 + 一次性票据保证，DO 名对不上即拒。
 */
export class ConnectorsFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** `GET /connections`：所有者的连接与每个 bot 的授予（ADR-0295 §3）。 */
  listConnections(identity: OwnerIdentity): ConnectionView[] {
    this.#k.ensureOwner(identity);
    return [...this.#k.connections.view().connections];
  }

  /** `PUT /connections/:connectionId/grants/:botId`：设某个 bot 对某个连接的授予（ADR-0290 §3）。 */
  setConnectionGrant(
    identity: OwnerIdentity,
    connectionId: string,
    botId: string,
    request: {
      readonly level: GrantLevel;
      readonly writeMode?: WriteMode | undefined;
      readonly client?: ConnectClient | undefined;
    },
    handoff: { readonly redirectUri: string; readonly returnOrigin: string | null },
  ): Promise<SetConnectionGrantResult> {
    this.#k.ensureOwner(identity);
    return this.#k.connections.setGrant(identity, connectionId, botId, request, handoff);
  }

  /** `GET /connectors`：「连接」页的 connector 目录（Add 段 / Add another account，ADR-0295 §3）。 */
  listConnectorCatalog(identity: OwnerIdentity): Promise<ConnectorCatalogEntryView[]> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.catalog();
  }

  /**
   * `POST /connections/:connectorId/authorize`（ADR-0289 §4 第 1 步）：建草稿、回授权 URL。`redirectUri` 是 Worker 按请求 origin 拼的共用回调；
   * `returnOrigin` 是 web 发起端已核过白名单的 origin（完成码交回它，ADR-0302）。
   */
  startConnectionAuthorization(
    identity: OwnerIdentity,
    connectorId: string,
    request: AuthorizeConnectionRequest,
    redirectUri: string,
    returnOrigin: string | null,
  ): Promise<StartAuthorizationResult> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.start(connectorId, request, redirectUri, returnOrigin);
  }

  /** `GET /connections/drafts/:draftId`：发起端轮询草稿结果（ADR-0295 §6）。 */
  connectionDraft(identity: OwnerIdentity, draftId: string): ConnectionDraftView | null {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.draft(draftId);
  }

  /** `POST /connections/drafts/:draftId/review`：带完成码看待确认的外部账号与默认别名（ADR-0302）。 */
  reviewConnectionDraft(
    identity: OwnerIdentity,
    draftId: string,
    code: string,
  ): Promise<ConnectionDraftView | null> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.review(draftId, code);
  }

  /** `POST /connections/drafts/:draftId/confirm`：带完成码确认新连接（ADR-0302），落成即推草稿结论给其他端。 */
  async confirmConnectionDraft(
    identity: OwnerIdentity,
    draftId: string,
    request: ConfirmConnectionRequest,
  ): Promise<ConfirmConnectionResult> {
    const k = this.#k;
    k.ensureOwner(identity);
    const result = await k.connectors.confirm(draftId, request.code, request.alias);
    if (result.ok) k.connections.pushConnectionDraft(draftId);
    return result;
  }

  /** `DELETE /connections/drafts/:draftId`：取消还在等 / 待确认的草稿。 */
  cancelConnectionDraft(identity: OwnerIdentity, draftId: string): Promise<boolean> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.cancel(draftId);
  }

  /** `POST /connections/:connectionId/picker { client }`（SIGLA-2401）：Google Drive「添加文件」的一次性 Picker 票据。 */
  startDrivePicker(
    identity: OwnerIdentity,
    connectionId: string,
    client: ConnectClient,
  ): Promise<StartPickerResult> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.startDrivePicker(connectionId, client);
  }

  /** 公开 `/connect/drive-picker/session`（SIGLA-2401）：Picker 页凭票据领 Picker 配置与 access token（只能一次）。 */
  async openDrivePicker(input: {
    readonly ownerId: string;
    readonly ticket: string;
  }): Promise<OpenedPicker | null> {
    if (!this.#k.ownsCallback(input.ownerId)) return null;
    return this.#k.connectors.openDrivePicker(input.ticket);
  }

  /** 公开 `/connect/drive-picker/files`（SIGLA-2401）：Picker 页交回选择（只能一次）；有结论即推一帧让各端刷新连接列表。 */
  async completeDrivePicker(input: {
    readonly ownerId: string;
    readonly ticket: string;
    readonly fileIds: readonly string[];
  }): Promise<CompletePickerResult> {
    const k = this.#k;
    if (!k.ownsCallback(input.ownerId)) return { ok: false };
    const result = await k.connectors.completeDrivePicker(input.ticket, input.fileIds);
    if (result.ok) k.connections.pushConnectionsChanged();
    return result;
  }

  /** `DELETE /connections/:connectionId/files/:fileId`（SIGLA-2401）：把一个文件移出 bot 的视野（Drive 上的文件不动）。 */
  removeDriveFile(identity: OwnerIdentity, connectionId: string, fileId: string): boolean {
    this.#k.ensureOwner(identity);
    return this.#k.connections.removeDriveFile(connectionId, fileId);
  }

  /** `PATCH /connections/:connectionId { alias }`（ADR-0295 §4）。 */
  renameConnection(
    identity: OwnerIdentity,
    connectionId: string,
    alias: string,
  ): ConnectionView | "connection_not_found" | "builtin" | "alias_taken" {
    this.#k.ensureOwner(identity);
    return this.#k.connections.rename(connectionId, alias);
  }

  /** `DELETE /connections/:connectionId`（ADR-0289 §7 / ADR-0295 §8）。 */
  disconnectConnection(
    identity: OwnerIdentity,
    connectionId: string,
  ): Promise<"disconnected" | "connection_not_found" | "builtin"> {
    this.#k.ensureOwner(identity);
    return this.#k.connections.disconnect(connectionId, identity.client);
  }

  // —— 所有者自加的远端 MCP（SIGLA-2405，ADR-0293 / ADR-0298 §5）：只有所有者在「连接」页手动添加，模型没有添加 MCP 的 tool ——

  /** `GET /connections/mcp`：已用 / 上限与每个自加 server 的状态。 */
  customMcpServers(identity: OwnerIdentity): CustomMcpServersView {
    this.#k.ensureOwner(identity);
    return this.#k.connections.customMcpServers();
  }

  /** `POST /connections/mcp/authorize`：新加 OAuth server 的授权草稿与授权 URL（SIGLA-2406）。 */
  startCustomMcpAuthorization(
    identity: OwnerIdentity,
    request: CustomMcpAuthorizeRequest,
    redirectUri: string,
    returnOrigin: string | null,
  ): Promise<
    | { readonly ok: true; readonly view: AuthorizeConnectionView }
    | { readonly ok: false; readonly error: CustomMcpAuthorizeFailure; readonly max?: number }
  > {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.startCustomMcpAuthorization(request, redirectUri, returnOrigin);
  }

  /** `POST /connections/mcp/probe`：探测（不落库）。 */
  probeCustomMcp(
    identity: OwnerIdentity,
    request: CustomMcpProbeRequest,
  ): Promise<CustomMcpResult<CustomMcpProbeView>> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.customMcp.probe(request);
  }

  /** `POST /connections/mcp`：保存即冻结。 */
  async saveCustomMcp(
    identity: OwnerIdentity,
    request: CustomMcpSaveRequest,
  ): Promise<CustomMcpResult<{ readonly connectionId: string }>> {
    const k = this.#k;
    k.ensureOwner(identity);
    const saved = await k.connectors.customMcp.save(request, identity.client);
    if (saved.ok) k.connections.pushConnectionsChanged();
    return saved;
  }

  /** `GET /connections/:id/mcp`：复核页。 */
  customMcpServer(
    identity: OwnerIdentity,
    connectionId: string,
  ): Promise<CustomMcpResult<CustomMcpServerView>> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.customMcp.view(connectionId);
  }

  /** `PATCH /connections/:id/mcp`：改叠加层 / 备注（不重新冻结）；停用 / 降级的 tool 即刻移出各 bot 的已加载集。 */
  async updateCustomMcp(
    identity: OwnerIdentity,
    connectionId: string,
    request: CustomMcpOverlayRequest,
  ): Promise<CustomMcpResult<CustomMcpServerView>> {
    const k = this.#k;
    k.ensureOwner(identity);
    const updated = await k.connectors.customMcp.updateOverlay(
      connectionId,
      request,
      identity.client,
    );
    if (updated.ok) k.connections.customMcpChanged();
    return updated;
  }

  /** `POST /connections/:id/mcp/refresh`：重新探测出 diff（不落库）。 */
  refreshCustomMcp(
    identity: OwnerIdentity,
    connectionId: string,
  ): Promise<CustomMcpResult<CustomMcpRefreshView>> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.customMcp.refresh(connectionId);
  }

  /** `PUT /connections/:id/mcp`：确认 diff 后重新冻结。 */
  async refreezeCustomMcp(
    identity: OwnerIdentity,
    connectionId: string,
    request: CustomMcpRefreezeRequest,
  ): Promise<CustomMcpResult<CustomMcpServerView>> {
    const k = this.#k;
    k.ensureOwner(identity);
    const updated = await k.connectors.customMcp.refreeze(connectionId, request, identity.client);
    if (updated.ok) k.connections.customMcpChanged();
    return updated;
  }

  /** `PUT /connections/mcp/keep`：降档后选保留哪几个（ADR-0298 §5）。 */
  keepCustomMcp(identity: OwnerIdentity, connectionIds: readonly string[]): CustomMcpResult<null> {
    const k = this.#k;
    k.ensureOwner(identity);
    const kept = k.connectors.customMcp.keep(connectionIds);
    if (kept.ok) k.connections.pushConnectionsChanged();
    return kept;
  }

  /** 公开回调 `/connect/callback` 转进来（ADR-0289 §4 第 3 步）：DO 名对不上 `state` 里的所有者即拒。 */
  completeConnectionAuthorization(input: {
    readonly state: ConnectOAuthState;
    readonly code: string | undefined;
    readonly error: string | undefined;
    readonly iss: string | undefined;
  }): Promise<CompleteAuthorizationResult> {
    if (!this.#k.ownsCallback(input.state.ownerId)) {
      return Promise.resolve({ outcome: "rejected", completionCode: null, returnOrigin: null });
    }
    return this.#k.connections.completeAuthorization(input);
  }

  /** `POST /connections/:connectorId/link`（ADR-0295 §7，SIGLA-2400）：账号绑定（Telegram）的草稿与 `t.me` 链接。 */
  startConnectionLink(
    identity: OwnerIdentity,
    connectorId: string,
    request: LinkConnectionRequest,
  ): Promise<StartLinkResult> {
    this.#k.ensureOwner(identity);
    return this.#k.connectors.startLink(connectorId, request);
  }

  /** 公开 webhook `/telegram/webhook` 转进来（SIGLA-2400）：私聊里的 `/start <payload>`；DO 名对不上即拒。 */
  async completeTelegramLink(input: {
    readonly ownerId: string;
    readonly nonce: string;
    readonly chatId: string;
    readonly account: string;
  }): Promise<CompleteLinkResult["outcome"]> {
    if (!this.#k.ownsCallback(input.ownerId)) return "rejected";
    return this.#k.connections.completeTelegramLink(input);
  }

  /** 公开 webhook 转进来（SIGLA-2380 review 第 1 条）：绑定回执上的「Disconnect」按钮；DO 名对不上即拒。 */
  async stopTelegramLink(input: {
    readonly ownerId: string;
    readonly chatId: string;
    readonly callbackQueryId: string;
  }): Promise<"disconnected" | "not_connected" | "rejected"> {
    if (!this.#k.ownsCallback(input.ownerId)) return "rejected";
    return this.#k.connections.stopTelegramLink(input);
  }

  /**
   * 云电脑连接代理入口（ADR-0300 §2，SIGLA-2407）：`ComputerEgress` 把容器打到内部 host 的请求按所有者转到这里。exec id 只在本 DO 的表里
   * 认（别的所有者的 id 查不到），回给脚本的 HTTP 状态与 JSON 体。
   */
  async proxyConnectorCall(request: {
    readonly execId: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
  }): Promise<{ readonly status: number; readonly json: string }> {
    const response: ConnectorProxyResponse = await this.#k.connectorProxy.handle(request);
    // RPC 边界传 JSON 文本：结果是任意 JSON，结构化克隆的类型推不出来。
    return { status: response.status, json: JSON.stringify(response.body) };
  }
}
