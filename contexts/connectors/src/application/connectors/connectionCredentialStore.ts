import { z } from "zod";

import { ConnectorToolError, type ServiceConnectorErrorCode } from "@sigla/agent-tooling";
import {
  openEnvelope,
  rewrapEnvelope,
  sealEnvelope,
  type KekRing,
} from "@sigla/shared-kernel/server";

import type { Connection } from "../../domain/connections/connection";
import type { ConnectionRepository } from "../../infrastructure/sqlite/repositories/connections/ConnectionRepository";
import type { ConnectionSecretRepository } from "../../infrastructure/sqlite/repositories/connections/ConnectionSecretRepository";
import type { AccessGrant, ConnectorCredentials } from "./connectorHttp";

// 连接凭据（ADR-0289 §3 §6，SIGLA-2391）：所有者 DO 内一只，负责解封、到期前 5 分钟主动刷新、401 后强刷、失效转 `needs_reauth`。
// - 明文只在取 token 这一次解出，不缓存在 DO 内存（每次调用现解）；
// - 刷新 single-flight：同一连接的并发调用等同一个 Promise；
// - 落库比对 `generation`：代际已变（别的刷新先落了、或 DO 驱逐后重放）就丢弃本次结果、改读库里的新 token；
// - 新 refresh token（轮换型）与新 access token 同一次密封落库，落库后才用新 access token。

/** 到期前多久主动刷新（ADR-0289 §6）。 */
export const PROACTIVE_REFRESH_MS = 5 * 60 * 1000;

/** 密封的明文：版本化 JSON。 */
const SecretPayloadSchema = z.strictObject({
  v: z.literal(1),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).nullable(),
});
type SecretPayload = z.output<typeof SecretPayloadSchema>;

/**
 * 自加 MCP 的密封明文（SIGLA-2405，ADR-0293 §2）：完整 server URL（路径里可能带 key）+ 可选的一个 key header；`oauth2` 的 server
 *（SIGLA-2406）另带授权服务器 issuer 与 token——URL 与 token 同一次密封，刷新时整份重封。与官方目录 OAuth 的形状互斥（`kind` 区分）。
 */
const CustomMcpOAuthSchema = z.strictObject({
  issuer: z.string().min(1).max(2048),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).nullable(),
});
const CustomMcpSecretSchema = z.strictObject({
  v: z.literal(1),
  kind: z.literal("custom_mcp"),
  url: z.string().min(1).max(2048),
  header: z.string().min(1).max(64).nullable(),
  key: z.string().min(1).max(4096).nullable(),
  oauth: CustomMcpOAuthSchema.optional(),
});
/** 自加 MCP 的 URL 与静态 key（OAuth token 不经这里出去：只由凭据仓按需现解、刷新）。 */
export interface CustomMcpSecret {
  readonly url: string;
  readonly header: string | null;
  readonly key: string | null;
}
/** 解封结果：`oauthIssuer` = `oauth2` server 冻结的授权服务器 issuer，其余为 null。 */
export interface OpenedCustomMcp extends CustomMcpSecret {
  readonly oauthIssuer: string | null;
}
export type CustomMcpOAuthTokens = z.output<typeof CustomMcpOAuthSchema>;

/** 一份密封明文里的 OAuth token，及换了 token 后整份重封的明文（官方目录与自加 MCP 两种形状）。 */
interface TokenView {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  reseal(tokens: { readonly accessToken: string; readonly refreshToken: string | null }): string;
}

function tokenViewOf(plain: string): TokenView | null {
  const json = safeJson(plain);
  const oauth = SecretPayloadSchema.safeParse(json);
  if (oauth.success) {
    return {
      accessToken: oauth.data.accessToken,
      refreshToken: oauth.data.refreshToken,
      reseal: (tokens) =>
        JSON.stringify({
          v: 1,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
        } satisfies SecretPayload),
    };
  }
  const custom = CustomMcpSecretSchema.safeParse(json);
  if (!custom.success || custom.data.oauth === undefined) return null;
  const data = custom.data;
  const current = custom.data.oauth;
  return {
    accessToken: current.accessToken,
    refreshToken: current.refreshToken,
    reseal: (tokens) =>
      JSON.stringify({
        ...data,
        oauth: { ...current, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken },
      }),
  };
}

/** 刷新端口（按 connector 的授权服务器适配器）。失效抛 `invalid_grant` 类错误，暂时不可用抛别的。 */
export interface TokenRefresher {
  refresh(refreshToken: string): Promise<{
    readonly accessToken: string;
    readonly refreshToken: string | null;
    readonly expiresAt: number;
  }>;
  /** 这个错误是不是「授权已失效」（转 `needs_reauth`），其余按暂时不可用。 */
  isInvalidGrant(error: unknown): boolean;
}

export interface ConnectionCredentialStoreDeps {
  readonly connections: () => ConnectionRepository;
  readonly secrets: () => ConnectionSecretRepository;
  readonly keks: () => Promise<KekRing>;
  readonly ownerId: () => string;
  readonly now: () => number;
  /** 连接失效时（转 `needs_reauth` 那一刻）通知：只记结构化日志；推送按「Routine 撞上」另判（SIGLA-2393）。 */
  readonly onNeedsReauth?: (connection: Connection) => void;
}

function fail(code: ServiceConnectorErrorCode, message: string) {
  return new ConnectorToolError<ServiceConnectorErrorCode>(code, message);
}

const UNAVAILABLE_MESSAGE =
  "this connection needs to be reconnected; ask the owner to reconnect it on the Connections page";

export class ConnectionCredentialStore {
  private readonly deps: ConnectionCredentialStoreDeps;
  /** 每个连接至多一个进行中的刷新（DO 单线程，内存 Map 即可）。 */
  private readonly refreshing = new Map<string, Promise<AccessGrant>>();

  constructor(deps: ConnectionCredentialStoreDeps) {
    this.deps = deps;
  }

  /** 首次授权 / 再授权：同一次密封落库（无条件覆盖，代际 +1）。须在调用方的同一同步段里与连接行一起写。 */
  async seal(
    connectionId: string,
    tokens: { readonly accessToken: string; readonly refreshToken: string | null },
  ): Promise<{ readonly sealed: Awaited<ReturnType<typeof sealEnvelope>> }> {
    const payload: SecretPayload = {
      v: 1,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
    const sealed = await sealEnvelope(await this.deps.keks(), JSON.stringify(payload), {
      kind: "connection_secret",
      ownerId: this.deps.ownerId(),
      connectionId,
    });
    return { sealed };
  }

  /**
   * 尽力请对方撤销一份密封凭据（断开连接、取消待确认的草稿，ADR-0289 §7）：现解出 refresh token（没有就用 access token）交给适配器，
   * 明文不出这一次调用。任何失败都只回 false，不抛、不重试。
   */
  async revokeSealed(
    connectionId: string,
    sealed: Awaited<ReturnType<typeof sealEnvelope>>,
    revoker: { revoke(token: string): Promise<void> },
  ): Promise<boolean> {
    try {
      const plain = await openEnvelope(await this.deps.keks(), sealed, {
        kind: "connection_secret",
        ownerId: this.deps.ownerId(),
        connectionId,
      });
      const tokens = tokenViewOf(plain);
      if (tokens === null) return false;
      await revoker.revoke(tokens.refreshToken ?? tokens.accessToken);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 自加 MCP：完整 URL 与 key（`oauth2` 另带 issuer 与 token）一起密封（ADR-0293 §2）。须在调用方的同一同步段里与连接行一起写。授权草稿
   * 暂存时 `connectionId` 是预分配的连接 id。
   */
  async sealCustomMcp(
    connectionId: string,
    secret: CustomMcpSecret,
    oauth?: CustomMcpOAuthTokens,
  ): Promise<Awaited<ReturnType<typeof sealEnvelope>>> {
    return sealEnvelope(
      await this.deps.keks(),
      JSON.stringify({
        v: 1,
        kind: "custom_mcp",
        url: secret.url,
        header: secret.header,
        key: secret.key,
        ...(oauth === undefined ? {} : { oauth }),
      }),
      { kind: "connection_secret", ownerId: this.deps.ownerId(), connectionId },
    );
  }

  /**
   * 解一份还没落成连接的自加 MCP 密封（授权草稿暂存的，SIGLA-2406）：不核连接状态、不重包。带 OAuth token（探测 / 保存要用）。解不开 →
   * null。
   */
  async openPendingCustomMcp(
    connectionId: string,
    sealed: Awaited<ReturnType<typeof sealEnvelope>>,
  ): Promise<(OpenedCustomMcp & { readonly oauth: CustomMcpOAuthTokens | null }) | null> {
    try {
      const plain = await openEnvelope(await this.deps.keks(), sealed, {
        kind: "connection_secret",
        ownerId: this.deps.ownerId(),
        connectionId,
      });
      const parsed = CustomMcpSecretSchema.safeParse(safeJson(plain));
      if (!parsed.success) return null;
      const { url, header, key, oauth } = parsed.data;
      return { url, header, key, oauthIssuer: oauth?.issuer ?? null, oauth: oauth ?? null };
    } catch {
      return null;
    }
  }

  /**
   * 自加 MCP 的明文（每次调用现解，不缓存）。连接不可用 / 没有凭据 → 抛 `connection_unavailable`。`allowNeedsReauth`：重新授权要读回
   * URL，那时连接正是 `needs_reauth`。
   */
  async openCustomMcp(
    connectionId: string,
    options: { readonly allowNeedsReauth?: boolean } = {},
  ): Promise<OpenedCustomMcp> {
    if (options.allowNeedsReauth === true) {
      const latest = this.deps.connections().get(connectionId);
      if (latest === null || latest.status === "disconnected") {
        throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
      }
    } else {
      this.assertUsable(connectionId);
    }
    const stored = this.deps.secrets().get(connectionId);
    if (stored === null) throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
    const ring = await this.deps.keks();
    const purpose = {
      kind: "connection_secret",
      ownerId: this.deps.ownerId(),
      connectionId,
    } as const;
    const plain = await openEnvelope(ring, stored.sealed, purpose);
    const rewrapped = await rewrapEnvelope(ring, stored.sealed, purpose);
    if (rewrapped !== null) this.deps.secrets().rewrap(connectionId, rewrapped, stored.generation);
    const parsed = CustomMcpSecretSchema.safeParse(safeJson(plain));
    if (!parsed.success) throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
    const { url, header, key, oauth } = parsed.data;
    return { url, header, key, oauthIssuer: oauth?.issuer ?? null };
  }

  /** 某个连接的凭据源（给 `ConnectorHttp`）。 */
  credentialsFor(connection: Connection, refresher: TokenRefresher): ConnectorCredentials {
    return {
      current: () => this.current(connection, refresher),
      refreshAfter: (rejected) => this.refreshAfter(connection, refresher, rejected),
      revoked: () => this.markNeedsReauth(connection),
    };
  }

  private async current(connection: Connection, refresher: TokenRefresher): Promise<AccessGrant> {
    this.assertUsable(connection.connectionId);
    const stored = this.deps.secrets().get(connection.connectionId);
    if (stored === null) {
      this.markNeedsReauth(connection);
      throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
    }
    const expiresAt = stored.expiresAt === null ? 0 : Date.parse(stored.expiresAt);
    if (expiresAt - this.deps.now() > PROACTIVE_REFRESH_MS) {
      const payload = await this.open(connection.connectionId, stored);
      return { token: payload.accessToken, generation: stored.generation };
    }
    return this.refreshOnce(connection, refresher, stored.generation);
  }

  private refreshAfter(
    connection: Connection,
    refresher: TokenRefresher,
    rejected: AccessGrant,
  ): Promise<AccessGrant> {
    return this.refreshOnce(connection, refresher, rejected.generation);
  }

  /**
   * single-flight 刷新：`observed` = 调用方看到的代际。库里代际已经比它新（别人刷过了）→ 直接用库里的；否则发刷新、按 `observed`
   * 比对落库，落不进（又被别人抢先）→ 读库里的新 token。
   */
  private refreshOnce(
    connection: Connection,
    refresher: TokenRefresher,
    observed: number,
  ): Promise<AccessGrant> {
    const id = connection.connectionId;
    const inflight = this.refreshing.get(id);
    if (inflight !== undefined) return inflight;
    const task = this.refresh(connection, refresher, observed).finally(() => {
      this.refreshing.delete(id);
    });
    this.refreshing.set(id, task);
    return task;
  }

  private async refresh(
    connection: Connection,
    refresher: TokenRefresher,
    observed: number,
  ): Promise<AccessGrant> {
    const id = connection.connectionId;
    const stored = this.deps.secrets().get(id);
    if (stored === null) {
      this.markNeedsReauth(connection);
      throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
    }
    const payload = await this.open(id, stored);
    if (stored.generation !== observed) {
      return { token: payload.accessToken, generation: stored.generation };
    }
    if (payload.refreshToken === null) {
      this.markNeedsReauth(connection);
      throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
    }
    let refreshed: Awaited<ReturnType<TokenRefresher["refresh"]>>;
    try {
      refreshed = await refresher.refresh(payload.refreshToken);
    } catch (error) {
      if (refresher.isInvalidGrant(error)) {
        this.markNeedsReauth(connection);
        throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
      }
      throw fail(
        "connector_unavailable",
        "the service could not refresh its authorization; try again later",
      );
    }
    const next = {
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken ?? payload.refreshToken,
    };
    const sealed = await sealEnvelope(await this.deps.keks(), payload.reseal(next), {
      kind: "connection_secret",
      ownerId: this.deps.ownerId(),
      connectionId: id,
    });
    const written = this.deps
      .secrets()
      .put(id, sealed, new Date(refreshed.expiresAt).toISOString(), stored.generation);
    if (written) return { token: next.accessToken, generation: stored.generation + 1 };
    // 代际已变：别的写先落了，以库里的为准。
    const latest = this.deps.secrets().get(id);
    if (latest === null) throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
    const latestPayload = await this.open(id, latest);
    return { token: latestPayload.accessToken, generation: latest.generation };
  }

  private async open(
    connectionId: string,
    stored: NonNullable<ReturnType<ConnectionSecretRepository["get"]>>,
  ): Promise<TokenView> {
    const ring = await this.deps.keks();
    const purpose = {
      kind: "connection_secret",
      ownerId: this.deps.ownerId(),
      connectionId,
    } as const;
    const plain = await openEnvelope(ring, stored.sealed, purpose);
    // KEK 轮换：读时发现旧版本即重包（ADR-0289 §3），不批量迁移。
    const rewrapped = await rewrapEnvelope(ring, stored.sealed, purpose);
    if (rewrapped !== null) this.deps.secrets().rewrap(connectionId, rewrapped, stored.generation);
    const tokens = tokenViewOf(plain);
    if (tokens === null) throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
    return tokens;
  }

  private assertUsable(connectionId: string): void {
    const latest = this.deps.connections().get(connectionId);
    if (latest === null || latest.status !== "active") {
      throw fail("connection_unavailable", UNAVAILABLE_MESSAGE);
    }
  }

  private markNeedsReauth(connection: Connection): void {
    const latest = this.deps.connections().get(connection.connectionId);
    if (latest === null || latest.status !== "active") return;
    this.deps.connections().markNeedsReauth(connection.connectionId);
    this.deps.onNeedsReauth?.(latest);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
