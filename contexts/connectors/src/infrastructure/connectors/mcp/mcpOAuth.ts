import { z } from "zod";

import type { OAuthProviderAdapter } from "../../../application/connections/connectionAuthorization";
import {
  guardedFetch,
  type GuardedFetchOptions,
} from "../../../application/connectors/connectorHttp";
import { API_BASE } from "../../../contract/base";
import type { EgressPolicy } from "../../../domain/connectors/egressPolicy";
import { OAuthInvalidGrantError, OAuthUnavailableError } from "../google/googleOAuth";

// 远端 MCP 的 OAuth（SIGLA-2399，ADR-0289 §4 远端 MCP 段）：按 MCP 2026-07-28 授权规范——
// 1. RFC 9728 受保护资源元数据（`<origin>/.well-known/oauth-protected-resource<path>`）找授权服务器，核 `resource` 与预期 server、授权服务器
//    在白名单里；
// 2. RFC 8414 授权服务器元数据，核 `issuer` 全等、PKCE 支持 S256、各端点主机过出网边界；
// 3. client 身份：授权服务器声明 `client_id_metadata_document_supported` 即用 CIMD（client_id = 本环境的 client metadata 文档 URL），
//    否则 DCR（RFC 7591，公开 client、`token_endpoint_auth_method: none`），注册结果按 issuer 存在所有者 DO 里复用；
// 4. 授权 / 换 token / 刷新都带 RFC 8707 `resource`；refresh token 每次轮换（Notion：旧的立即作废），新 token 由凭据仓先落库。
// 身份：Notion 在授权码换 token 的回包里给 `workspace_id` / `user_id` / `workspace_name`（没有 OIDC），外部账号主体 = workspace + user。
// 判官：https://developers.notion.com/guides/mcp/build-mcp-client · https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization

export interface McpOAuthConfig {
  /** MCP server 的 URL（受保护资源元数据按它的路径找）。 */
  readonly serverUrl: string;
  /**
   * RFC 8707 `resource` 与受保护资源元数据里 `resource` 的预期值；缺省 = `serverUrl`。自加 MCP 用不带查询串的规范 URL（SIGLA-2406：URL
   * 按凭据对待，查询串里可能带 key，不能发给授权服务器）。
   */
  readonly resource?: string;
  /** 预期的授权服务器 issuer。 */
  readonly issuer: string;
  /** 授权页显示名（「Continue to Notion」）。 */
  readonly providerName: string;
  /** 出网白名单（清单 `egress`）。 */
  readonly egress: readonly string[];
  /** 本地替身的回环 origin（只在 `SIGLA_ENV = local` 给出）。 */
  readonly devLoopbackOrigin?: string;
  /**
   * 外部账号身份（SIGLA-2406）：给了就用它，不从 token 回包里读（自加 MCP 没有统一的身份字段，一个 server 一个连接，主体 = server origin）。
   * 缺省 = Notion 的 `workspace_id` / `user_id` / `workspace_name`。
   */
  readonly identity?: { readonly subject: string; readonly account: string };
  /**
   * 受保护资源元数据里已不再列这个授权服务器时怎么判（SIGLA-2406，ADR-0293 §4）：缺省 `unavailable`（官方目录：Sigla 发版更新配置）；
   * `reauth` = 当授权失效（连接转 `needs_reauth`，所有者重新授权时按授权服务器变更走复核），不静默改连别的授权服务器。
   */
  readonly onIssuerMissing?: "unavailable" | "reauth";
}

/** 受保护资源元数据已不再列冻结的授权服务器（`onIssuerMissing: reauth` 时按授权失效处理）。 */
export class McpAuthorizationServerChangedError extends Error {
  constructor() {
    super("the MCP server no longer lists the frozen authorization server");
    this.name = "McpAuthorizationServerChangedError";
  }
}

/** CIMD 文档的路径（`https://<bot 域名>/oauth/client-metadata.json`，ADR-0289 §4）：与共用回调同一 origin。 */
export const CLIENT_METADATA_PATH = "/oauth/client-metadata.json";

/** client 身份按 issuer 存（所有者 DO，ADR-0289 §4）：DCR 的注册结果，或第一次用的 CIMD URL——刷新 / 撤销要用同一个 client_id。 */
export interface McpClientRegistrations {
  get(issuer: string): string | null;
  put(issuer: string, clientId: string): void;
}

const ProtectedResourceSchema = z.looseObject({
  resource: z.string(),
  authorization_servers: z.array(z.string()).min(1),
});

const AuthorizationServerSchema = z.looseObject({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  registration_endpoint: z.string().optional(),
  revocation_endpoint: z.string().optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
  client_id_metadata_document_supported: z.boolean().optional(),
});
type AuthorizationServer = z.output<typeof AuthorizationServerSchema>;

const RegistrationSchema = z.looseObject({ client_id: z.string().min(1) });

const TokenResponseSchema = z.looseObject({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  // Notion 只在授权码换 token 时给身份（刷新时没有）
  workspace_id: z.string().min(1).max(100).optional(),
  user_id: z.string().min(1).max(100).optional(),
  workspace_name: z.string().max(200).optional(),
});

function resourceOf(config: McpOAuthConfig): string {
  return config.resource ?? config.serverUrl;
}

function policyOf(config: McpOAuthConfig): EgressPolicy {
  return {
    allowHosts: config.egress,
    ...(config.devLoopbackOrigin === undefined
      ? {}
      : { devLoopbackOrigin: config.devLoopbackOrigin }),
  };
}

/** RFC 9728 §3.1：资源路径插在 well-known 之后（`https://h/mcp` → `https://h/.well-known/oauth-protected-resource/mcp`）。 */
export function protectedResourceMetadataUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  const path = url.pathname === "/" ? "" : url.pathname;
  return `${url.origin}/.well-known/oauth-protected-resource${path}`;
}

/**
 * RFC 8414 §3.1：issuer 带路径时 well-known 插在 host 与路径之间（`https://a/t1` → `https://a/.well-known/oauth-authorization-server/t1`）。
 * 不带路径时与直接拼接相同。
 */
export function authorizationServerMetadataUrl(issuer: string): string {
  const url = new URL(issuer);
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
  return `${url.origin}/.well-known/oauth-authorization-server${path}`;
}

/** 规范的资源标识（SIGLA-2406）：去掉查询串与 fragment（查询串里可能带 key，不发给授权服务器）。 */
export function canonicalMcpResource(serverUrl: string): string {
  const url = new URL(serverUrl);
  return `${url.origin}${url.pathname}`;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** 授权服务器的一个端点：主机须过出网边界（元数据被篡改也指不到别处）。 */
function sameEgress(config: McpOAuthConfig, endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if (config.devLoopbackOrigin !== undefined) return url.origin === config.devLoopbackOrigin;
    return url.protocol === "https:" && config.egress.includes(url.hostname);
  } catch {
    return false;
  }
}

async function getJson(
  config: McpOAuthConfig,
  fetcher: GuardedFetchOptions["fetch"],
  url: string,
): Promise<unknown> {
  let response: { readonly status: number; readonly text: string };
  try {
    response = await guardedFetch(
      { policy: policyOf(config), fetch: fetcher },
      { method: "GET", url, headers: { accept: "application/json" } },
    );
  } catch {
    throw new OAuthUnavailableError();
  }
  if (response.status !== 200) throw new OAuthUnavailableError();
  return safeJson(response.text);
}

/**
 * 自加 MCP 的第一步发现（SIGLA-2406）：只读受保护资源元数据（RFC 9728，server 自己的 host），核 `resource` 与规范 URL 一致，回它列的
 * 授权服务器（调用方再按 URL 规则逐个筛）。没有元数据 / 不合规 → 抛 {@link OAuthUnavailableError}。
 */
export async function discoverMcpAuthorizationServers(
  input: {
    readonly serverUrl: string;
    readonly serverHost: string;
    readonly devLoopbackOrigin?: string;
  },
  fetcher: GuardedFetchOptions["fetch"],
): Promise<readonly string[]> {
  const config: McpOAuthConfig = {
    serverUrl: input.serverUrl,
    resource: canonicalMcpResource(input.serverUrl),
    issuer: "",
    providerName: "",
    egress: [input.serverHost],
    ...(input.devLoopbackOrigin === undefined
      ? {}
      : { devLoopbackOrigin: input.devLoopbackOrigin }),
  };
  const resource = ProtectedResourceSchema.safeParse(
    await getJson(config, fetcher, protectedResourceMetadataUrl(input.serverUrl)),
  );
  if (!resource.success || resource.data.resource !== resourceOf(config)) {
    throw new OAuthUnavailableError();
  }
  return resource.data.authorization_servers;
}

/** 发现：受保护资源 → 授权服务器元数据，逐条核对。任何一条对不上都按不可用（不连别的授权服务器）。 */
export async function discoverMcpAuthorizationServer(
  config: McpOAuthConfig,
  fetcher: GuardedFetchOptions["fetch"],
): Promise<AuthorizationServer> {
  const resource = ProtectedResourceSchema.safeParse(
    await getJson(config, fetcher, protectedResourceMetadataUrl(config.serverUrl)),
  );
  if (!resource.success || resource.data.resource !== resourceOf(config)) {
    throw new OAuthUnavailableError();
  }
  if (!resource.data.authorization_servers.includes(config.issuer)) {
    throw config.onIssuerMissing === "reauth"
      ? new McpAuthorizationServerChangedError()
      : new OAuthUnavailableError();
  }
  const metadata = AuthorizationServerSchema.safeParse(
    await getJson(config, fetcher, authorizationServerMetadataUrl(config.issuer)),
  );
  if (!metadata.success) throw new OAuthUnavailableError();
  const server = metadata.data;
  const endpoints = [
    server.authorization_endpoint,
    server.token_endpoint,
    ...(server.registration_endpoint === undefined ? [] : [server.registration_endpoint]),
    ...(server.revocation_endpoint === undefined ? [] : [server.revocation_endpoint]),
  ];
  if (
    server.issuer !== config.issuer ||
    !(server.code_challenge_methods_supported ?? []).includes("S256") ||
    !endpoints.every((endpoint) => sameEgress(config, endpoint))
  ) {
    throw new OAuthUnavailableError();
  }
  return server;
}

/**
 * client 身份：已用过的优先（同一 issuer 一直用同一个 client_id，刷新才对得上）；没有则 CIMD（client_id = 回调同 origin 的 metadata 文档
 * URL），授权服务器不支持再 DCR；都不行 → 不可用。
 */
async function clientIdFor(
  config: McpOAuthConfig,
  fetcher: GuardedFetchOptions["fetch"],
  server: AuthorizationServer,
  registrations: McpClientRegistrations,
  redirectUri: string,
): Promise<string> {
  const stored = registrations.get(server.issuer);
  if (stored !== null) return stored;
  if (server.client_id_metadata_document_supported === true) {
    const metadataUrl = `${new URL(redirectUri).origin}${API_BASE}${CLIENT_METADATA_PATH}`;
    registrations.put(server.issuer, metadataUrl);
    return metadataUrl;
  }
  if (server.registration_endpoint === undefined) throw new OAuthUnavailableError();
  let response: { readonly status: number; readonly text: string };
  try {
    response = await guardedFetch(
      { policy: policyOf(config), fetch: fetcher },
      {
        method: "POST",
        url: server.registration_endpoint,
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          client_name: "Sigla",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
      },
    );
  } catch {
    throw new OAuthUnavailableError();
  }
  const parsed = RegistrationSchema.safeParse(safeJson(response.text));
  if ((response.status !== 200 && response.status !== 201) || !parsed.success) {
    throw new OAuthUnavailableError();
  }
  registrations.put(server.issuer, parsed.data.client_id);
  return parsed.data.client_id;
}

async function postToken(
  config: McpOAuthConfig,
  fetcher: GuardedFetchOptions["fetch"],
  tokenEndpoint: string,
  form: Record<string, string>,
  now: number,
): Promise<z.output<typeof TokenResponseSchema> & { readonly expiresAt: number }> {
  let response: { readonly status: number; readonly text: string };
  try {
    response = await guardedFetch(
      { policy: policyOf(config), fetch: fetcher },
      {
        method: "POST",
        url: tokenEndpoint,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({ ...form, resource: resourceOf(config) }).toString(),
      },
    );
  } catch {
    throw new OAuthUnavailableError();
  }
  const json = safeJson(response.text);
  if (response.status === 400 || response.status === 401) {
    if (
      typeof json === "object" &&
      json !== null &&
      "error" in json &&
      json.error === "invalid_grant"
    ) {
      throw new OAuthInvalidGrantError();
    }
    throw new OAuthUnavailableError();
  }
  const parsed = TokenResponseSchema.safeParse(json);
  if (response.status !== 200 || !parsed.success) throw new OAuthUnavailableError();
  return { ...parsed.data, expiresAt: now + parsed.data.expires_in * 1000 };
}

/**
 * 远端 MCP 授权服务器的适配器。`prepare` 先做发现与 client 身份（异步、可能要 DCR），之后同一个实例里的 `authorizeUrl` /
 * `exchange` / 刷新 / 撤销都用它的结果。
 */
export function createMcpOAuthProvider(
  config: McpOAuthConfig,
  fetcher: GuardedFetchOptions["fetch"],
  registrations: McpClientRegistrations,
  now: () => number,
): OAuthProviderAdapter {
  let resolved: { readonly server: AuthorizationServer; readonly clientId: string } | null = null;
  const ensure = async (redirectUri?: string) => {
    if (resolved !== null) return resolved;
    const server = await discoverMcpAuthorizationServer(config, fetcher);
    // 刷新 / 撤销时没有回调地址：只能复用已有的身份（CIMD 或已注册的 DCR）
    const clientId =
      redirectUri === undefined
        ? registrations.get(server.issuer)
        : await clientIdFor(config, fetcher, server, registrations, redirectUri);
    if (clientId === null) throw new OAuthUnavailableError();
    resolved = { server, clientId };
    return resolved;
  };
  const mustResolved = () => {
    if (resolved === null) throw new OAuthUnavailableError();
    return resolved;
  };
  return {
    providerName: config.providerName,
    issuer: config.issuer,
    prepare: async (redirectUri) => {
      await ensure(redirectUri);
    },
    authorizeUrl: (input) => {
      const { server, clientId } = mustResolved();
      const url = new URL(server.authorization_endpoint);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: input.redirectUri,
        state: input.state,
        code_challenge: input.codeChallenge,
        code_challenge_method: "S256",
        resource: resourceOf(config),
        prompt: "consent",
        ...(input.scopes.length === 0 ? {} : { scope: input.scopes.join(" ") }),
      }).toString();
      return url.toString();
    },
    exchange: async (input) => {
      const { server, clientId } = await ensure(input.redirectUri);
      const token = await postToken(
        config,
        fetcher,
        server.token_endpoint,
        {
          grant_type: "authorization_code",
          code: input.code,
          redirect_uri: input.redirectUri,
          code_verifier: input.codeVerifier,
          client_id: clientId,
        },
        now(),
      );
      const scopes = (token.scope ?? "").split(" ").filter((scope) => scope !== "");
      if (config.identity !== undefined) {
        return {
          accessToken: token.access_token,
          refreshToken: token.refresh_token ?? null,
          expiresAt: token.expiresAt,
          scopes,
          ...config.identity,
        };
      }
      if (token.workspace_id === undefined || token.user_id === undefined) {
        throw new OAuthUnavailableError();
      }
      return {
        accessToken: token.access_token,
        refreshToken: token.refresh_token ?? null,
        expiresAt: token.expiresAt,
        scopes,
        subject: `${token.workspace_id}:${token.user_id}`,
        account: token.workspace_name?.trim() || token.workspace_id,
      };
    },
    issuerMatches: (iss) => iss === undefined || iss === config.issuer,
    revoke: async (token) => {
      const { server, clientId } = await ensure();
      if (server.revocation_endpoint === undefined) throw new OAuthUnavailableError();
      const response = await guardedFetch(
        { policy: policyOf(config), fetch: fetcher },
        {
          method: "POST",
          url: server.revocation_endpoint,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token, client_id: clientId }).toString(),
        },
      );
      if (response.status !== 200) throw new OAuthUnavailableError();
    },
    refresher: {
      refresh: async (refreshToken) => {
        const { server, clientId } = await ensure();
        const token = await postToken(
          config,
          fetcher,
          server.token_endpoint,
          { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId },
          now(),
        );
        return {
          accessToken: token.access_token,
          refreshToken: token.refresh_token ?? null,
          expiresAt: token.expiresAt,
        };
      },
      isInvalidGrant: (error) =>
        error instanceof OAuthInvalidGrantError ||
        error instanceof McpAuthorizationServerChangedError,
    },
  };
}

/**
 * 端点解析（同 Google：假服务器只靠可配置的 base URL 接入，生产拒非 Notion 域名）：未覆盖 → 生产 Notion；覆盖只在 `SIGLA_ENV = local`
 * 生效且必须是本机回环裸 origin（替身在 `<origin>/mcp` 提供 MCP、在根路径提供 well-known 与 OAuth 端点）；部署环境带覆盖 → 抛错（该
 * connector 视为未配置）。
 */
export function resolveMcpEndpoints(input: {
  readonly siglaEnv: string | undefined;
  readonly overrideBaseUrl: string | undefined;
  readonly serverUrl: string;
  readonly issuer: string;
}): { readonly serverUrl: string; readonly issuer: string; readonly devLoopbackOrigin?: string } {
  const override = input.overrideBaseUrl?.trim() ?? "";
  if (override === "") return { serverUrl: input.serverUrl, issuer: input.issuer };
  if (input.siglaEnv !== "local") {
    throw new Error("an MCP base URL override is only allowed when SIGLA_ENV is local");
  }
  const base = new URL(override);
  if (
    base.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(base.hostname) ||
    base.pathname !== "/" ||
    base.search !== ""
  ) {
    throw new Error("the MCP base URL override must be a bare loopback origin");
  }
  return {
    serverUrl: `${base.origin}${new URL(input.serverUrl).pathname}`,
    issuer: base.origin,
    devLoopbackOrigin: base.origin,
  };
}
