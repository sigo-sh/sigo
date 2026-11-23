import type { ConnectorManifest } from "@sigla/agent-tooling";

import type { ConnectionGrant } from "../../domain/connections/connection";
import {
  CONNECTION_DRAFT_TTL_MS,
  type ConnectClient,
  type ConnectionDraftFailure,
  type LinkConnectionView,
} from "../../domain/connections/connectionDraft";
import {
  telegramLinkUrl,
  telegramStartPayload,
} from "../../domain/connectors/telegram/telegramTools";
import { hashOAuthNonce, newOAuthNonce } from "../../infrastructure/crypto/connectOAuthState";
import type { ConnectorsDb } from "../../infrastructure/sqlite/connectorsDatabase";

// 账号绑定（`account_link`，ADR-0289 §2 / ADR-0295 §7，SIGLA-2400）：平台持凭据、所有者证明外部账号归属。v1 只有 Telegram：
// 1. `start`：建草稿（一次性 nonce 的哈希 + 完成码的哈希 + 发起端 + bot 勾选，10 分钟），回 `t.me/<平台 bot>?start=<所有者 id><nonce>`
//    与完成码（只在发起端这份回执里）；
// 2. `complete`：平台 bot 的 webhook 收到 `/start <payload>`（secret token 已核）后按所有者 id 转进来——按 nonce 原子消费草稿（对、
//    未过期、只一次）：
//    - 同一外部账号（chat）已有连接 → 写回同一连接（含断开过的：按这次勾选重新授予）——这个 chat 所有者早先确认过；
//    - 新 chat → 草稿停在 `confirming`、暂存 chat_id 与显示名（SIGLA-2380 review 第 1 条）。链接 / 二维码 10 分钟内被别人拿到、在
//      别人的 Telegram 里点了 Start，所有者在发起端看到的是对方的账号名，不确认就不落；
// 3. 发起端轮询草稿；`confirming` 时带完成码看账号（`review`）、确认（`confirm`，落连接 + 按勾选授予 `read`）或取消——这几步与 OAuth
//    共用 `ConnectionAuthorizationService`（ADR-0302 的确认流，暂存里没有凭据）。连接只存 chat_id（非 secret，外部账号主体）与显示名。

/** 一次性 nonce：24 字节随机 → base64url 32 字符（`telegramStartPayload` 的格式）。 */
export function newLinkNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export interface ConnectionLinkDeps {
  readonly db: () => ConnectorsDb;
  readonly maxConnections: () => Promise<number>;
}

export type StartLinkResult =
  | { readonly ok: true; readonly view: LinkConnectionView }
  | {
      readonly ok: false;
      readonly reason: "connector_unavailable" | "bot_not_found" | "connection_limit";
    };

/**
 * 绑定结论：`reconnected` 写回已有连接 / `confirming` 新 chat 等所有者在发起端确认 / `failed` 消费了但没落（到上限） / `rejected` 根本
 * 不能消费（重放、过期、伪造）。
 */
export type CompleteLinkResult =
  | {
      readonly outcome: "reconnected";
      readonly draftId: string;
      readonly connectionId: string;
    }
  | { readonly outcome: "confirming"; readonly draftId: string }
  | {
      readonly outcome: "failed";
      readonly draftId: string;
      readonly failure: ConnectionDraftFailure;
    }
  | { readonly outcome: "rejected" };

export class ConnectionLinkService {
  private readonly deps: ConnectionLinkDeps;

  constructor(deps: ConnectionLinkDeps) {
    this.deps = deps;
  }

  async start(input: {
    readonly ownerId: string;
    readonly manifest: ConnectorManifest;
    /** 本环境平台 bot 的用户名（不带 `@`）；没配 → 不可用。 */
    readonly botUsername: string | null;
    readonly botIds: readonly string[];
    readonly client: ConnectClient;
    readonly nonce: string;
  }): Promise<StartLinkResult> {
    if (input.manifest.auth !== "account_link" || input.botUsername === null) {
      return { ok: false, reason: "connector_unavailable" };
    }
    const db = this.deps.db();
    const botIds = [...new Set(input.botIds)];
    if (botIds.some((botId) => db.bots.get(botId) === null)) {
      return { ok: false, reason: "bot_not_found" };
    }
    if (db.connections.countLive(input.manifest.id) >= (await this.deps.maxConnections())) {
      return { ok: false, reason: "connection_limit" };
    }
    const nonceHash = await hashOAuthNonce(input.nonce);
    const completionCode = newOAuthNonce();
    const completionHash = await hashOAuthNonce(completionCode);
    const draft = this.deps.db().connectionDrafts.create({
      connectorId: input.manifest.id,
      client: input.client,
      botIds,
      nonceHash,
      codeVerifier: "",
      redirectUri: "",
      ttlMs: CONNECTION_DRAFT_TTL_MS,
      targetConnectionId: null,
      returnOrigin: null,
      completionHash,
    });
    return {
      ok: true,
      view: {
        draftId: draft.draftId,
        linkUrl: telegramLinkUrl(
          input.botUsername,
          telegramStartPayload(input.ownerId, input.nonce),
        ),
        expiresAt: draft.expiresAt,
        completionCode,
      },
    };
  }

  async complete(input: {
    readonly connectorId: string;
    readonly nonce: string;
    /** 外部账号主体（Telegram：私聊 chat_id）。 */
    readonly subject: string;
    /** 外部账号显示名（`@username` / 名字）。 */
    readonly account: string;
    /**
     * 这个外部账号不能绑给本所有者（ADR-0306 §3）：`account_taken` 已归别的所有者（1:1）；`limit` 本所有者已绑着另一个账号（每网一个，
     * 发起端提示先解绑原账号）。照样消费草稿（重放无效、发起端看到失败），不落连接。
     */
    readonly refuse?: Extract<ConnectionDraftFailure, "account_taken" | "limit">;
  }): Promise<CompleteLinkResult> {
    const nonceHash = await hashOAuthNonce(input.nonce);
    const limit = await this.deps.maxConnections();
    // 以下全在一个同步段里：草稿消费、连接、授予、草稿结论一起提交。
    const db = this.deps.db();
    const draft = db.connectionDrafts.consumeByNonce(input.connectorId, nonceHash);
    if (draft === null) return { outcome: "rejected" };
    const fail = (failure: ConnectionDraftFailure): CompleteLinkResult => {
      db.connectionDrafts.settle(draft.draftId, { status: "failed", failure });
      return { outcome: "failed", draftId: draft.draftId, failure };
    };
    if (input.refuse !== undefined) return fail(input.refuse);
    const existing = db.connections.findBySubject(input.connectorId, input.subject);
    if (existing !== null) {
      const wasDisconnected = existing.status === "disconnected";
      if (wasDisconnected && db.connections.countLive(input.connectorId) >= limit) {
        return fail("limit");
      }
      db.connections.reauthorized(existing.connectionId, input.account, []);
      if (wasDisconnected) {
        db.connections.setGrants(readGrants(db, existing.connectionId, draft.botIds));
      }
      db.connectionDrafts.settle(draft.draftId, {
        status: "active",
        connectionId: existing.connectionId,
        reconnected: true,
        externalAccount: input.account,
      });
      return {
        outcome: "reconnected",
        draftId: draft.draftId,
        connectionId: existing.connectionId,
      };
    }
    if (db.connections.countLive(input.connectorId) >= limit) return fail("limit");
    // 新 chat：不落，停在待确认（确认时再核一次上限与同一 chat）。
    db.connectionDrafts.holdLink(
      draft.draftId,
      {
        connectionId: db.connections.newId(),
        externalSubject: input.subject,
        externalAccount: input.account,
      },
      CONNECTION_DRAFT_TTL_MS,
    );
    return { outcome: "confirming", draftId: draft.draftId };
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
