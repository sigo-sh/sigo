import {
  createAccountService,
  readAccountServiceConfig,
  type AccountService,
} from "@herdbeat/accounts/server";
import {
  ACCOUNT_ENVIRONMENTS_PATH,
  ENVIRONMENT_LINK_STATUS_PATH,
  isAccountKey,
  isAccountToken,
  isEnvironmentKey,
  RELAY_PROTOCOL,
} from "@herdbeat/relay/contract";
import {
  findEnvironmentLink,
  listEnvironmentLinks,
  unlinkAccountEnvironments,
} from "@herdbeat/relay/server";

import { handleAccountEnvironments, handleEnvironmentLinkStatus } from "./account-environments.ts";
import { openDatabase } from "./database.ts";
import { ENVIRONMENT_KEY_HEADER, type EnvironmentRelay } from "./environment-relay.ts";
import { matchRoute } from "./routes.ts";

export { EnvironmentRelay } from "./environment-relay.ts";

interface Env {
  ENVIRONMENT_RELAY: DurableObjectNamespace<EnvironmentRelay>;
  DB: D1Database;
  HERDBEAT_WEB_ORIGIN: string;
  // 旧的浏览器发现密钥（{ 账号名: { discovery } }）；HERD-40 改为账号代签后删除。
  HERDBEAT_ACCOUNTS?: string;
  // 账号服务（accounts context）：缺密钥或 origin 时账号路由不可用。
  BETTER_AUTH_SECRET?: string;
  HERDBEAT_SERVICE_ORIGIN?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  HERDBEAT_ENVIRONMENT_QUOTA?: string;
}

function readAccounts(json: string | undefined): Record<string, string> {
  const input: unknown = JSON.parse(json || "{}");
  if (typeof input !== "object" || !input || Array.isArray(input))
    throw new Error("Invalid HERDBEAT_ACCOUNTS.");
  const keys = new Set<string>();
  const entries: [string, string][] = [];
  for (const [account, value] of Object.entries(input)) {
    const config: unknown = value;
    if (
      !/^[a-zA-Z0-9_-]{1,64}$/.test(account) ||
      typeof config !== "object" ||
      !config ||
      !("discovery" in config) ||
      !isAccountKey(config.discovery) ||
      keys.has(config.discovery)
    )
      throw new Error("Invalid HERDBEAT_ACCOUNTS.");
    keys.add(config.discovery);
    entries.push([account, config.discovery]);
  }
  return Object.fromEntries(entries);
}

async function sameCredential(presented: string, expected: string) {
  const encoder = new TextEncoder();
  const digests = await Promise.all(
    [presented, expected].map((key) => crypto.subtle.digest("SHA-256", encoder.encode(key))),
  );
  const [one, two] = digests;
  return one && two && crypto.subtle.timingSafeEqual(one, two);
}

/** 浏览器凭据换成账号 id：账号 JWT 用 JWKS 本地验签；旧发现密钥按 HERDBEAT_ACCOUNTS 比对。 */
async function browserAccount(
  credential: string | undefined,
  env: Env,
  accounts: AccountService | undefined,
): Promise<string | undefined> {
  if (isAccountToken(credential)) return accounts?.verifyAccountToken(credential);
  if (!isAccountKey(credential)) return;
  let account: string | undefined;
  for (const [name, discovery] of Object.entries(readAccounts(env.HERDBEAT_ACCOUNTS)))
    if (await sameCredential(credential, discovery)) account = name;
  return account;
}

function webSocketProtocols(request: Request) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return;
  const protocols = request.headers
    .get("Sec-WebSocket-Protocol")
    ?.split(",")
    .map((value) => value.trim());
  if (protocols?.[0] !== RELAY_PROTOCOL) return;
  return protocols;
}

async function environmentStatuses(env: Env, ids: string[]) {
  return Promise.all(ids.map((id) => env.ENVIRONMENT_RELAY.getByName(id).status()));
}

export default {
  async fetch(request, env) {
    // 账号服务与中继同一个 Worker、同一个 D1（ADR-0002/0003）；accounts 拥有的路径先交给它。
    const accountConfig = readAccountServiceConfig(env);
    const url = new URL(request.url);
    const db = openDatabase(env.DB);
    const accounts = accountConfig
      ? createAccountService(db, accountConfig, {
          beforeDeleteAccount: (accountId) => unlinkAccountEnvironments(db, accountId),
        })
      : undefined;
    if (accountConfig && accounts) {
      const accountResponse = accounts.handle(request);
      if (accountResponse) return accountResponse;
      if (url.pathname === ACCOUNT_ENVIRONMENTS_PATH)
        return handleAccountEnvironments(request, accounts, accountConfig, db, (ids) =>
          environmentStatuses(env, ids),
        );
      if (url.pathname === ENVIRONMENT_LINK_STATUS_PATH)
        return handleEnvironmentLinkStatus(request, db);
    }

    const route = matchRoute(url);
    if (!route) return new Response(null, { status: 404 });
    const webOrigin = env.HERDBEAT_WEB_ORIGIN;

    if (route.role === "discovery") {
      if (request.headers.get("Origin") !== webOrigin) return new Response(null, { status: 403 });
      const cors = { "Access-Control-Allow-Origin": webOrigin, "Cache-Control": "no-store" };
      if (request.method === "OPTIONS")
        return new Response(null, {
          status: 204,
          headers: {
            ...cors,
            "Access-Control-Allow-Methods": "GET",
            "Access-Control-Allow-Headers": "Authorization",
          },
        });
      const credential = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
      const account = isAccountKey(credential)
        ? await browserAccount(credential, env, undefined)
        : undefined;
      if (!account) return new Response(null, { status: 401, headers: cors });
      if (request.method !== "GET") return new Response(null, { status: 405, headers: cors });
      const ids = await listEnvironmentLinks(db, account);
      const statuses = await environmentStatuses(env, ids);
      return Response.json(
        ids.map((id, index) => ({ id, online: statuses[index]?.online === true })),
        { headers: cors },
      );
    }

    const protocols = webSocketProtocols(request);
    if (!protocols) return new Response(null, { status: 426 });
    const relay = env.ENVIRONMENT_RELAY.getByName(route.id);

    if (route.role === "browser") {
      if (request.headers.get("Origin") !== webOrigin) return new Response(null, { status: 403 });
      if (protocols.length !== 2) return new Response(null, { status: 426 });
      const account = await browserAccount(protocols[1], env, accounts);
      if (!account) return new Response(null, { status: 401 });
      const link = await findEnvironmentLink(db, route.id);
      if (link?.accountId !== account) return new Response(null, { status: 403 });
      return relay.fetch(request);
    }

    // Companion 与它开的隧道不带共享密钥：Companion 用登记的环境密钥应答挑战，隧道 id 只发给通过挑战的连接。
    if (protocols.length !== 1) return new Response(null, { status: 426 });
    if (route.role === "tunnel") return relay.fetch(request);

    const publicKey = url.searchParams.get("key");
    if (!isEnvironmentKey(publicKey)) return new Response(null, { status: 400 });
    const link = await findEnvironmentLink(db, route.id);
    if (!link) return new Response(null, { status: 404 });
    if (link.publicKey !== publicKey) return new Response(null, { status: 409 });
    const headers = new Headers(request.headers);
    headers.set(ENVIRONMENT_KEY_HEADER, link.publicKey);
    return relay.fetch(new Request(request, { headers }));
  },
} satisfies ExportedHandler<Env>;
