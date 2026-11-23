import type { ConnectorManifest } from "@sigla/agent-tooling";

import {
  CONNECTION_ALIAS_PATTERN,
  defaultConnectionAlias,
  scopesCover,
  type ConnectionGrant,
} from "../../domain/connections/connection";
import {
  CONNECTION_DRAFT_TTL_MS,
  effectiveDraftStatus,
  type AuthorizeConnectionView,
  type ConnectClient,
  type ConnectionDraftFailure,
  type ConnectionDraftView,
  type ConnectorCatalogEntryView,
} from "../../domain/connections/connectionDraft";
import {
  hashOAuthNonce,
  newOAuthNonce,
  newPkcePair,
  sealConnectOAuthState,
  type ConnectOAuthState,
} from "../../infrastructure/crypto/connectOAuthState";
import type { ConnectorsDb } from "../../infrastructure/sqlite/connectorsDatabase";
import type { HeldConnection } from "../../infrastructure/sqlite/repositories/connections/ConnectionDraftRepository";
import type {
  ConnectionCredentialStore,
  TokenRefresher,
} from "../connectors/connectionCredentialStore";

// 连接的授权流（ADR-0289 §4 / ADR-0295 §5 §6，SIGLA-2391；生命周期 SIGLA-2393，ADR-0302）：所有者 DO 里的用例。
// 1. `start`：建草稿（PKCE verifier + 一次性 nonce 的哈希 + 发起端 + bot 勾选 + 重新授权的目标连接），封加密 `state`，回授权 URL；
//    该 connector 已有上限个连接时拒（重新授权不算新增）；
// 2. `complete`：Worker 解开 `state` 后转进来——原子消费草稿（nonce 对、未过期、只一次）、核 issuer（RFC 9207）、用 verifier 换 token、
//    读外部账号身份：
//    - 同一外部账号已有连接 → 写回同一连接（授予与别名不变，§9；已断开的按草稿勾选重新授予），草稿即 `active`；
//    - 重新授权指定了目标连接、换来的却是别的账号 → `account_mismatch`，token 尽力撤销；
//    - 新账号 → 凭据密封暂存进草稿、草稿转 `confirming`，生成**完成码**（只经发起端自己的通道回去，ADR-0302），等发起端出示它确认
//      账号与别名（`confirm`）才落连接与授予。这把授权流绑回发起它的那一端：授权链接被转给别人，同意后完成码落在别人那一端，
//      发起者拿不到，草稿只会过期（RFC 6749 §10.12）；
// 3. 发起端轮询草稿（`draftView`）、带完成码看待确认的账号（`review`）、确认（`confirm`）或取消（`cancel`）。

/** 授权服务器适配器（按 connector 的 `oauth.provider`）。 */
export interface OAuthProviderAdapter {
  /** 授权页的提供方名（「Continue to Google」）。 */
  readonly providerName: string;
  /** 预期 issuer（封进 `state`，回调时比对）。 */
  readonly issuer: string;
  /**
   * 授权前的异步准备（远端 MCP：RFC 9728 / 8414 发现与 client 身份，必要时 DCR，SIGLA-2399）。`start` 拿授权 URL 前、`complete` 换
   * token 前各调一次；Google 没有。失败抛错 → 该 connector 此刻不可用。
   */
  prepare?(redirectUri: string): Promise<void>;
  authorizeUrl(input: {
    readonly redirectUri: string;
    readonly scopes: readonly string[];
    readonly state: string;
    readonly codeChallenge: string;
  }): string;
  exchange(input: {
    readonly code: string;
    readonly redirectUri: string;
    readonly codeVerifier: string;
  }): Promise<{
    readonly accessToken: string;
    readonly refreshToken: string | null;
    readonly expiresAt: number;
    readonly scopes: readonly string[];
    readonly subject: string;
    readonly account: string;
  }>;
  /** 回调里的 `iss` 参数（带了就必须对得上）。 */
  issuerMatches(iss: string | undefined): boolean;
  readonly refresher: TokenRefresher;
  /** 请对方撤销这个 token（refresh token 优先：Google 撤 refresh 即撤整份授权）。失败抛错，调用方尽力而为。 */
  revoke(token: string): Promise<void>;
}

export interface ConnectionAuthorizationDeps {
  readonly db: () => ConnectorsDb;
  readonly credentials: ConnectionCredentialStore;
  /** 官方目录 connector 的清单（只认 `auth: oauth2`）。 */
  readonly manifestOf: (connectorId: string) => ConnectorManifest | undefined;
  /** 本环境已配好 OAuth app 的适配器；没配 → null（该 connector 不可用）。 */
  readonly providerFor: (manifest: ConnectorManifest) => OAuthProviderAdapter | null;
  readonly stateKey: () => Promise<CryptoKey>;
  /** 每个 connector 的连接数上限（KV 可调，缺省 5）。 */
  readonly maxConnections: () => Promise<number>;
  /** 账号绑定类 connector（`account_link`）在本环境配好没有（Telegram：平台 bot token 与用户名，SIGLA-2400）。 */
  readonly linkAvailable?: (manifest: ConnectorManifest) => boolean;
  readonly now: () => number;
}

export type StartAuthorizationResult =
  | { readonly ok: true; readonly view: AuthorizeConnectionView }
  | {
      readonly ok: false;
      readonly reason:
        "connector_unavailable" | "bot_not_found" | "connection_not_found" | "connection_limit";
    };

/**
 * 回调结论：`connected` 落了连接（重新授权）；`confirming` 新账号待发起端确认（带完成码，回调把它交给发起端的通道）；`failed` 草稿
 * 消费了但没连上（所有者拒绝 / 换 token 失败 / issuer 不对 / 换了账号 / 到上限）；`rejected` 草稿根本不能消费（nonce 重放、草稿过期或
 * 不存在）——不动任何状态。
 */
export type CompleteAuthorizationResult = (
  | { readonly outcome: "connected" | "failed" | "rejected"; readonly completionCode: null }
  | { readonly outcome: "confirming"; readonly completionCode: string }
) & {
  /** web 发起端的 origin（「已完成」页落在它下面，把完成码广播给发起页）；其余端与 `rejected` 为 null。 */
  readonly returnOrigin: string | null;
};

/** `confirm`：别名不合规 / 被占 → 草稿不动，所有者改了再确认；草稿不在、不是待确认、过期或完成码不对 → `not_found`。 */
export type ConfirmConnectionResult =
  | { readonly ok: true; readonly view: ConnectionDraftView }
  | { readonly ok: false; readonly reason: "not_found" | "alias_invalid" | "alias_taken" };

const REJECTED: CompleteAuthorizationResult = {
  outcome: "rejected",
  completionCode: null,
  returnOrigin: null,
};

export class ConnectionAuthorizationService {
  private readonly deps: ConnectionAuthorizationDeps;

  constructor(deps: ConnectionAuthorizationDeps) {
    this.deps = deps;
  }

  /** 本环境能连的官方目录 connector：OAuth 已配好；带已连数与上限（没连过的进 Add 段，连过的给「Add another account」）。 */
  async catalog(manifests: readonly ConnectorManifest[]): Promise<ConnectorCatalogEntryView[]> {
    const limit = await this.deps.maxConnections();
    const db = this.deps.db();
    return manifests.flatMap((manifest): ConnectorCatalogEntryView[] => {
      if (manifest.source !== "catalog") return [];
      // 账号绑定（Telegram，SIGLA-2400）：本环境平台 bot 配好才列。
      if (manifest.auth === "account_link") {
        return this.deps.linkAvailable?.(manifest) === true
          ? [
              {
                connectorId: manifest.id,
                title: manifest.title,
                provider: manifest.title,
                method: "link",
                connected: db.connections.countLive(manifest.id),
                limit,
              },
            ]
          : [];
      }
      if (manifest.auth !== "oauth2") return [];
      const provider = this.deps.providerFor(manifest);
      return provider === null
        ? []
        : [
            {
              connectorId: manifest.id,
              title: manifest.title,
              provider: provider.providerName,
              method: "oauth",
              connected: db.connections.countLive(manifest.id),
              limit,
            },
          ];
    });
  }

  async start(input: {
    readonly ownerId: string;
    readonly connectorId: string;
    readonly botIds: readonly string[];
    readonly client: ConnectClient;
    readonly redirectUri: string;
    /** 重新授权某个连接（Reconnect）；新建连接不给。 */
    readonly connectionId: string | null;
    /** web 发起端的 origin（已核过白名单）；其余端 null。 */
    readonly returnOrigin: string | null;
    /**
     * 开写的增量授权（ADR-0290 §4）：对 `connectionId` 这个连接加要写 scope（Google `include_granted_scopes=true`），回调拿到后把这个
     * bot 的授予落为 `write`。
     */
    readonly grantBotId?: string;
  }): Promise<StartAuthorizationResult> {
    const manifest = this.deps.manifestOf(input.connectorId);
    if (manifest === undefined || manifest.oauth === undefined) {
      return { ok: false, reason: "connector_unavailable" };
    }
    const provider = this.deps.providerFor(manifest);
    if (provider === null) return { ok: false, reason: "connector_unavailable" };
    const db = this.deps.db();
    const botIds = [...new Set(input.botIds)];
    if (botIds.some((botId) => db.bots.get(botId) === null)) {
      return { ok: false, reason: "bot_not_found" };
    }
    if (input.grantBotId !== undefined) {
      if (input.connectionId === null || (manifest.oauth.writeScopes ?? []).length === 0) {
        return { ok: false, reason: "connector_unavailable" };
      }
      if (db.bots.get(input.grantBotId) === null) return { ok: false, reason: "bot_not_found" };
    }
    const writeScopes = manifest.oauth.writeScopes ?? [];
    // 要不要连写 scope 一起要：开写的增量授权恒要；重新授权（Reconnect）时这个连接已有 bot 被授予 Write、或原授权本就含写 scope →
    // 也要（SIGLA-2380 review 第 3 条：只要读会让重新授权后的连接丢写 scope，Write 授予名存实亡）。
    let withWrite = input.grantBotId !== undefined;
    if (input.connectionId !== null) {
      const target = db.connections.get(input.connectionId);
      if (
        target === null ||
        target.connectorId !== manifest.id ||
        target.status === "disconnected"
      ) {
        return { ok: false, reason: "connection_not_found" };
      }
      const connectionId = target.connectionId;
      withWrite ||=
        writeScopes.length > 0 &&
        (scopesCover(target.scopes, writeScopes) ||
          db.connections
            .grants()
            .some((grant) => grant.connectionId === connectionId && grant.level === "write"));
    } else if (db.connections.countLive(manifest.id) >= (await this.deps.maxConnections())) {
      return { ok: false, reason: "connection_limit" };
    }
    if (provider.prepare !== undefined) {
      try {
        await provider.prepare(input.redirectUri);
      } catch {
        return { ok: false, reason: "connector_unavailable" };
      }
    }
    const nonce = newOAuthNonce();
    const pkce = await newPkcePair();
    const nonceHash = await hashOAuthNonce(nonce);
    const draft = this.deps.db().connectionDrafts.create({
      connectorId: manifest.id,
      client: input.client,
      botIds,
      nonceHash,
      codeVerifier: pkce.verifier,
      redirectUri: input.redirectUri,
      ttlMs: CONNECTION_DRAFT_TTL_MS,
      targetConnectionId: input.connectionId,
      returnOrigin: input.client === "web" ? input.returnOrigin : null,
      grantBotId: input.grantBotId ?? null,
    });
    const state = await sealConnectOAuthState(await this.deps.stateKey(), {
      ownerId: input.ownerId,
      draftId: draft.draftId,
      nonce,
      issuer: provider.issuer,
      client: input.client,
      connectorId: manifest.id,
      expiresAt: Date.parse(draft.expiresAt),
    });
    return {
      ok: true,
      view: {
        draftId: draft.draftId,
        authorizeUrl: provider.authorizeUrl({
          redirectUri: input.redirectUri,
          // 增量授权 / 带 Write 的重新授权要读 + 写；其余只要读（scope 起步最小，ADR-0289 §5）。
          scopes: withWrite
            ? [...manifest.oauth.readScopes, ...writeScopes]
            : manifest.oauth.readScopes,
          state,
          codeChallenge: pkce.challenge,
        }),
      },
    };
  }

  async complete(input: {
    readonly ownerId: string;
    readonly state: ConnectOAuthState;
    readonly code: string | undefined;
    readonly error: string | undefined;
    readonly iss: string | undefined;
  }): Promise<CompleteAuthorizationResult> {
    const { state } = input;
    const draft = this.deps
      .db()
      .connectionDrafts.consume(state.draftId, await hashOAuthNonce(state.nonce));
    if (draft === null || draft.connectorId !== state.connectorId) return REJECTED;
    const { returnOrigin } = draft;
    const fail = (failure: ConnectionDraftFailure): CompleteAuthorizationResult => {
      this.deps.db().connectionDrafts.settle(draft.draftId, { status: "failed", failure });
      return { outcome: "failed", completionCode: null, returnOrigin };
    };
    const manifest = this.deps.manifestOf(draft.connectorId);
    const provider = manifest === undefined ? null : this.deps.providerFor(manifest);
    if (manifest === undefined || provider === null) return fail("error");
    if (input.error !== undefined || input.code === undefined) {
      return fail(input.error === "access_denied" ? "denied" : "error");
    }
    if (state.issuer !== provider.issuer || !provider.issuerMatches(input.iss)) {
      return fail("error");
    }
    let tokens: Awaited<ReturnType<OAuthProviderAdapter["exchange"]>>;
    try {
      await provider.prepare?.(draft.redirectUri);
      tokens = await provider.exchange({
        code: input.code,
        redirectUri: draft.redirectUri,
        codeVerifier: draft.codeVerifier,
      });
    } catch {
      return fail("error");
    }
    // 拿到了 token 却不落：尽力请对方撤销（不等结果、不影响结论）。
    const discard = (failure: ConnectionDraftFailure): CompleteAuthorizationResult => {
      void provider.revoke(tokens.refreshToken ?? tokens.accessToken).catch(() => undefined);
      return fail(failure);
    };
    const limit = await this.deps.maxConnections();
    const existing = this.deps.db().connections.findBySubject(manifest.id, tokens.subject);
    if (draft.targetConnectionId !== null && existing?.connectionId !== draft.targetConnectionId) {
      return discard("account_mismatch");
    }
    if (existing !== null) {
      const wasDisconnected = existing.status === "disconnected";
      if (wasDisconnected && this.deps.db().connections.countLive(manifest.id) >= limit) {
        return discard("limit");
      }
      let sealed;
      try {
        ({ sealed } = await this.deps.credentials.seal(existing.connectionId, tokens));
      } catch {
        return discard("error");
      }
      // 以下在一个同步段里：凭据、状态、（断开过的）授予、草稿结论一起提交。
      const db = this.deps.db();
      db.connections.reauthorized(existing.connectionId, tokens.account, tokens.scopes);
      db.connectionSecrets.put(
        existing.connectionId,
        sealed,
        new Date(tokens.expiresAt).toISOString(),
        null,
      );
      if (wasDisconnected) {
        db.connections.setGrants(readGrants(db, existing.connectionId, draft.botIds));
      }
      // 开写的增量授权（ADR-0290 §4）：拿到了写 scope 才把这个 bot 的授予落为 `write`；所有者在同意页取消了写那一项 → 凭据照常写回
      //（仍是这个账号的有效授权），授予保持原级别，草稿记 `denied`。
      if (draft.grantBotId !== null) {
        const writeScopes = manifest.oauth?.writeScopes ?? [];
        if (!scopesCover(tokens.scopes, writeScopes) || db.bots.get(draft.grantBotId) === null) {
          db.connectionDrafts.settle(draft.draftId, { status: "failed", failure: "denied" });
          return { outcome: "failed", completionCode: null, returnOrigin };
        }
        db.connections.setGrants([
          { connectionId: existing.connectionId, botId: draft.grantBotId, level: "write" },
        ]);
      }
      db.connectionDrafts.settle(draft.draftId, {
        status: "active",
        connectionId: existing.connectionId,
        reconnected: true,
        externalAccount: tokens.account,
      });
      // 审计（ADR-0299 §6）：只记 id、connector、有没有新增 scope 与发起端
      db.audit.append({
        botId: null,
        approvalId: null,
        stage: "connection_reauthorized",
        detail: {
          connectionId: existing.connectionId,
          connector: manifest.id,
          addedScopes: tokens.scopes.some((scope) => !existing.scopes.includes(scope)),
          client: draft.client,
        },
      });
      return { outcome: "connected", completionCode: null, returnOrigin };
    }
    if (this.deps.db().connections.countLive(manifest.id) >= limit) return discard("limit");
    const connectionId = this.deps.db().connections.newId();
    let sealed;
    try {
      ({ sealed } = await this.deps.credentials.seal(connectionId, tokens));
    } catch {
      // 密封失败（KEK 配置坏了）：什么都不暂存。
      return discard("error");
    }
    const completionCode = newOAuthNonce();
    const completionHash = await hashOAuthNonce(completionCode);
    this.deps.db().connectionDrafts.hold(
      draft.draftId,
      {
        connectionId,
        sealed,
        tokenExpiresAt: new Date(tokens.expiresAt).toISOString(),
        externalSubject: tokens.subject,
        externalAccount: tokens.account,
        scopes: tokens.scopes,
      },
      { completionHash, ttlMs: CONNECTION_DRAFT_TTL_MS },
    );
    return { outcome: "confirming", completionCode, returnOrigin };
  }

  draftView(draftId: string): ConnectionDraftView | null {
    const draft = this.deps.db().connectionDrafts.get(draftId);
    if (draft === null) return null;
    const status = effectiveDraftStatus(draft, this.deps.now());
    const connection =
      status === "active" && draft.connectionId !== null
        ? this.deps.db().connections.get(draft.connectionId)
        : null;
    return {
      draftId: draft.draftId,
      connectorId: draft.connectorId,
      status,
      connectionId: status === "active" ? draft.connectionId : null,
      reconnected: status === "active" && draft.reconnected,
      failure: status === "failed" ? draft.failure : null,
      externalAccount: status === "active" ? draft.externalAccount : null,
      alias: connection?.alias ?? null,
    };
  }

  /** 带完成码看待确认的账号与预填别名（确认弹窗，ADR-0295 §5 第 4 步）。完成码不对 → null（与草稿不在同一回应）。 */
  async review(draftId: string, completionCode: string): Promise<ConnectionDraftView | null> {
    const db = this.deps.db();
    const held = db.connectionDrafts.held(draftId, await hashOAuthNonce(completionCode));
    const draft = db.connectionDrafts.get(draftId);
    if (held === null || draft === null) return null;
    return {
      draftId,
      connectorId: draft.connectorId,
      status: "confirming",
      connectionId: null,
      reconnected: false,
      failure: null,
      externalAccount: held.externalAccount,
      alias: defaultConnectionAlias(
        aliasSeedOf(held.externalAccount),
        draft.connectorId,
        db.connections.aliasesOf(draft.connectorId),
      ),
    };
  }

  /**
   * 发起端确认（ADR-0302）：完成码对得上才把暂存的凭据落成连接、按草稿勾选授予 `read`。别名缺省用默认别名。确认那一刻再核一次上限
   * 与同一账号（别的草稿抢先连了同一个账号 → 失败，不建重复连接）。
   */
  async confirm(
    draftId: string,
    completionCode: string,
    requestedAlias: string | undefined,
  ): Promise<ConfirmConnectionResult> {
    const completionHash = await hashOAuthNonce(completionCode);
    const limit = await this.deps.maxConnections();
    // 以下全在一个同步段里：连接、凭据、授予、草稿结论一起提交，不会出现没有凭据的 active 连接。
    const db = this.deps.db();
    const held = db.connectionDrafts.held(draftId, completionHash);
    const draft = db.connectionDrafts.get(draftId);
    if (held === null || draft === null) return { ok: false, reason: "not_found" };
    const taken = db.connections.aliasesOf(draft.connectorId);
    const alias =
      requestedAlias ??
      defaultConnectionAlias(aliasSeedOf(held.externalAccount), draft.connectorId, taken);
    if (!CONNECTION_ALIAS_PATTERN.test(alias)) return { ok: false, reason: "alias_invalid" };
    if (taken.has(alias)) return { ok: false, reason: "alias_taken" };
    if (
      db.connections.countLive(draft.connectorId) >= limit ||
      db.connections.findBySubject(draft.connectorId, held.externalSubject) !== null
    ) {
      db.connectionDrafts.settle(draftId, {
        status: "failed",
        failure: db.connections.countLive(draft.connectorId) >= limit ? "limit" : "error",
      });
      const view = this.mustView(draftId);
      await this.revokeHeld(draft.connectorId, held);
      return { ok: true, view };
    }
    db.connections.create({
      connectionId: held.connectionId,
      connectorId: draft.connectorId,
      alias,
      externalAccount: held.externalAccount,
      externalSubject: held.externalSubject,
      scopes: held.scopes,
    });
    // 账号绑定（Telegram）没有凭据：只落连接与授予。
    if (held.sealed !== null) {
      db.connectionSecrets.put(held.connectionId, held.sealed, held.tokenExpiresAt, null);
    }
    db.connections.setGrants(readGrants(db, held.connectionId, draft.botIds));
    db.connectionDrafts.settle(draftId, {
      status: "active",
      connectionId: held.connectionId,
      reconnected: false,
      externalAccount: held.externalAccount,
    });
    db.audit.append({
      botId: null,
      approvalId: null,
      stage: "connection_created",
      detail: {
        connectionId: held.connectionId,
        connector: draft.connectorId,
        client: draft.client,
      },
    });
    return { ok: true, view: this.mustView(draftId) };
  }

  /** 取消还在等 / 待确认的草稿；待确认的暂存凭据尽力请对方撤销。 */
  async cancel(draftId: string): Promise<boolean> {
    const db = this.deps.db();
    const draft = db.connectionDrafts.get(draftId);
    const held =
      draft?.status === "confirming" ? db.connectionDrafts.heldForCleanup(draftId) : null;
    const cancelled = db.connectionDrafts.cancel(draftId) !== null;
    if (cancelled && held !== null && draft !== null)
      await this.revokeHeld(draft.connectorId, held);
    return cancelled;
  }

  private async revokeHeld(connectorId: string, held: HeldConnection): Promise<void> {
    if (held.sealed === null) return;
    const manifest = this.deps.manifestOf(connectorId);
    const provider = manifest === undefined ? null : this.deps.providerFor(manifest);
    if (provider === null) return;
    await this.deps.credentials.revokeSealed(held.connectionId, held.sealed, provider);
  }

  private mustView(draftId: string): ConnectionDraftView {
    const view = this.draftView(draftId);
    if (view === null) throw new Error("draft vanished");
    return view;
  }
}

/** 新连接（或断开后重连）按草稿勾选的 bot 授予 `read`（ADR-0290 §3）；勾选里已不存在的 bot 跳过。 */
function readGrants(
  db: ConnectorsDb,
  connectionId: string,
  botIds: readonly string[],
): ConnectionGrant[] {
  return botIds
    .filter((botId) => db.bots.get(botId) !== null)
    .map((botId) => ({ connectionId, botId, level: "read" }));
}

/** 默认别名的种子：Telegram 显示名 `@name` 去掉前导 `@`（`defaultConnectionAlias` 按 `@` 切邮箱本地部分）。 */
function aliasSeedOf(account: string): string {
  return account.replace(/^@/, "");
}
