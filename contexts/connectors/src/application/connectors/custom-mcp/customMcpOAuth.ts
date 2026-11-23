import { parseCustomMcpUrl } from "../../../domain/connectors/custom-mcp/customMcp";
import {
  canonicalMcpResource,
  createMcpOAuthProvider,
  discoverMcpAuthorizationServers,
  type McpClientRegistrations,
} from "../../../infrastructure/connectors/mcp/mcpOAuth";
import type { OAuthProviderAdapter } from "../../connections/connectionAuthorization";

// 自加 MCP 的 OAuth（SIGLA-2406，ADR-0293 §2 / §4，ADR-0289 §4）：授权流照官方目录的远端 MCP（RFC 9728 → RFC 8414 → CIMD 优先退 DCR →
// PKCE S256 + RFC 8707），差在三处——
// 1. 授权服务器不是代码里写死的：从 server 的受保护资源元数据里找，issuer 按 server URL 同一套规则校验（https、443、域名、拒绝名单），
//    授权 / 换 token / 注册端点只能在 server host 或 issuer host 上（出网只到注册时的 origin + 授权服务器 origin）；
// 2. 一个 server 一个连接，外部账号主体 = server origin（没有统一的身份字段）；
// 3. DCR / CIMD 的 client 身份按（server origin, issuer）存（ticket：DCR 结果按 server origin 存），两个 server 共用一个授权服务器也不
//    串用 client_id。
// 冻结后授权服务器只认冻结的那个：受保护资源元数据不再列它 → 按授权失效（连接转 needs_reauth），重新授权时发现换了 → 视同 server 变更
// 先复核（ADR-0293 §4），不静默改连。

export interface CustomMcpOAuthTarget {
  /** 完整 server URL（凭据对待；`resource` 只发规范形状，不带查询串）。 */
  readonly url: string;
  readonly host: string;
  readonly origin: string;
}

/** 选出并校验授权服务器：冻结的仍被列着就用它，否则第一个。不合规 / 没有 → null。 */
export async function resolveCustomMcpIssuer(
  target: CustomMcpOAuthTarget,
  input: {
    readonly fetch: typeof fetch;
    readonly devLoopbackOrigin?: string;
    /** 重新授权：冻结的 issuer（还被列着就沿用）。 */
    readonly preferred?: string | null;
  },
): Promise<{ readonly issuer: string; readonly host: string; readonly origin: string } | null> {
  let servers: readonly string[];
  try {
    servers = await discoverMcpAuthorizationServers(
      {
        serverUrl: target.url,
        serverHost: target.host,
        ...(input.devLoopbackOrigin === undefined
          ? {}
          : { devLoopbackOrigin: input.devLoopbackOrigin }),
      },
      input.fetch,
    );
  } catch {
    return null;
  }
  const chosen =
    input.preferred !== undefined && input.preferred !== null && servers.includes(input.preferred)
      ? input.preferred
      : servers[0];
  if (chosen === undefined) return null;
  const verdict = parseCustomMcpUrl(
    chosen,
    input.devLoopbackOrigin === undefined ? {} : { devLoopbackOrigin: input.devLoopbackOrigin },
  );
  // issuer 不许带查询串（RFC 8414 §2）；规范化后须与原文一致，免得比对时两边形状不同
  if (
    !verdict.ok ||
    new URL(verdict.url).search !== "" ||
    stripSlash(verdict.url) !== stripSlash(chosen)
  ) {
    return null;
  }
  return { issuer: chosen, host: verdict.host, origin: verdict.origin };
}

function stripSlash(url: string): string {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

/** client 身份按（server origin, issuer）存：两台 server 共用授权服务器也各用各的 client_id。 */
function scopedRegistrations(
  registrations: McpClientRegistrations,
  serverOrigin: string,
): McpClientRegistrations {
  const keyOf = (issuer: string) => `custom ${serverOrigin} ${issuer}`;
  return {
    get: (issuer) => registrations.get(keyOf(issuer)),
    put: (issuer, clientId) => registrations.put(keyOf(issuer), clientId),
  };
}

/** 一台自加 server 在一个授权服务器上的 OAuth 适配器。 */
export function customMcpOAuthProvider(input: {
  readonly target: CustomMcpOAuthTarget;
  readonly issuer: string;
  readonly issuerHost: string;
  readonly fetch: typeof fetch;
  readonly registrations: McpClientRegistrations;
  readonly now: () => number;
  readonly devLoopbackOrigin?: string;
}): OAuthProviderAdapter {
  const { target } = input;
  return createMcpOAuthProvider(
    {
      serverUrl: target.url,
      resource: canonicalMcpResource(target.url),
      issuer: input.issuer,
      providerName: input.issuerHost,
      egress: [...new Set([target.host, input.issuerHost])],
      ...(input.devLoopbackOrigin === undefined
        ? {}
        : { devLoopbackOrigin: input.devLoopbackOrigin }),
      identity: { subject: target.origin, account: target.origin },
      onIssuerMissing: "reauth",
    },
    input.fetch,
    scopedRegistrations(input.registrations, target.origin),
    input.now,
  );
}
