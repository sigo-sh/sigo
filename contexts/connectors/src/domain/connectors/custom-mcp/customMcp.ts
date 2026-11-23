import { entitlementLapsed, type EntitlementSnapshot } from "@sigla/agent-tooling";

import { checkEgress } from "../egressPolicy";

// 所有者自加的远端 MCP server（ADR-0293，SIGLA-2405）：URL 规则、清单 id 与 tool 命名、所有者叠加层的取值。零运行时依赖：两壳的添加 /
// 复核页也经 `.` 门用这里的常量与校验（表单当场报错，服务端同一份规则再判一次）。

/**
 * 认证方式（ADR-0293 §2）：`none` · `api_key`（一个 header）· `oauth2`（MCP 授权流：RFC 9728 发现 → CIMD / DCR → PKCE + RFC 8707，
 * SIGLA-2406）。
 */
export const CUSTOM_MCP_AUTHS = ["none", "api_key", "oauth2"] as const;
export type CustomMcpAuth = (typeof CUSTOM_MCP_AUTHS)[number];

/**
 * 新加 OAuth server 的授权草稿用的 connector id（SIGLA-2406）：授权在保存之前（没 token 列不出 tool），slug 还没定，草稿先挂在这个占位 id
 * 上；保存时才落成 `mcp_<slug>` 的连接。不带 `mcp_` 前缀，不会和任何自加 server 的清单 id 撞。重新授权已有的 server 用它自己的
 * `mcp_<slug>`。
 */
export const CUSTOM_MCP_OAUTH_DRAFT_CONNECTOR = "custom_mcp";

/**
 * 每个 tool 的影响级别（ADR-0293 §3）：`send` 对外写·发出（初值，逐次确认）· `own` 自有写（`taintedAuto` 恒 never）· `read` 只读
 *（调用仍过参数闸，§6）。永不能是资金写。
 */
export const CUSTOM_MCP_LEVELS = ["send", "own", "read"] as const;
export type CustomMcpLevel = (typeof CUSTOM_MCP_LEVELS)[number];
export const CUSTOM_MCP_DEFAULT_LEVEL: CustomMcpLevel = "send";

export function isCustomMcpLevel(value: unknown): value is CustomMcpLevel {
  return (CUSTOM_MCP_LEVELS as readonly unknown[]).includes(value);
}

/**
 * server 状态：`active` 可用 · `needs_review` server 端清单变了、待所有者复核（变了的 tool 回 `mcp_tool_changed`）。「超出档位」不是状态，
 * 由权益现算（ADR-0298 §5：升档自动恢复、不用重新复核）。
 */
export const CUSTOM_MCP_STATUSES = ["active", "needs_review"] as const;
export type CustomMcpStatus = (typeof CUSTOM_MCP_STATUSES)[number];

/** slug：清单 id 是 `mcp_<slug>`，tool 名 `mcp_<slug>__<tool>`。不许 `_`（免得和命名空间分隔符 `__` 混）。 */
export const CUSTOM_MCP_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;
export const CUSTOM_MCP_SLUG_MAX = 24;

/** 所有者备注上限（ADR-0293 §3）。 */
export const CUSTOM_MCP_NOTE_MAX = 200;

/** api_key 的 header 名：`Authorization`（按 `Bearer <key>` 发）或一个 `X-` 开头的名字（ADR-0293 §2）。 */
export const CUSTOM_MCP_HEADER_PATTERN = /^(?:authorization|x-[a-z0-9-]{1,62})$/i;
export const CUSTOM_MCP_KEY_MAX = 4096;
export const CUSTOM_MCP_URL_MAX = 2048;

/** 清单 id 前缀。 */
export const CUSTOM_MCP_ID_PREFIX = "mcp_";

export function customMcpConnectorId(slug: string): string {
  return `${CUSTOM_MCP_ID_PREFIX}${slug}`;
}

/**
 * 复核页上按当前填的名字显示 tool 全名：探测按建议的 slug 生成清洗名，所有者改了名字后前缀跟着换（保存时服务端按新 slug 重新生成）。
 */
export function customMcpToolNameFor(name: string, fromSlug: string, toSlug: string): string {
  const from = `${customMcpConnectorId(fromSlug)}__`;
  return name.startsWith(from)
    ? `${customMcpConnectorId(toSlug)}__${name.slice(from.length)}`
    : name;
}

/** 是不是自加 MCP 的清单 id（`mcp_<slug>`）。 */
export function isCustomMcpConnectorId(connectorId: string): boolean {
  return (
    connectorId.startsWith(CUSTOM_MCP_ID_PREFIX) &&
    CUSTOM_MCP_SLUG_PATTERN.test(connectorId.slice(CUSTOM_MCP_ID_PREFIX.length))
  );
}

/** 是不是自加 MCP 的 tool 名（`mcp_<slug>__<tool>`）：客户端据此认出确认卡（名字是动态的，进不了静态名单）。 */
export function isCustomMcpToolName(name: string): boolean {
  const separator = name.indexOf("__");
  return separator > 0 && isCustomMcpConnectorId(name.slice(0, separator));
}

export type CustomMcpUrlError =
  | "invalid_url"
  | "not_https"
  | "port_not_allowed"
  | "credentials_in_url"
  | "fragment_not_allowed"
  | "host_not_allowed"
  | "too_long";

export type CustomMcpUrlVerdict =
  | {
      readonly ok: true;
      /** 规范化后的完整 URL（凭据对待，ADR-0293 §2：只进密封存储）。 */
      readonly url: string;
      /** 明文元数据只存它（界面、卡片、审计、日志都只显示 origin）。 */
      readonly origin: string;
      readonly host: string;
    }
  | { readonly ok: false; readonly error: CustomMcpUrlError };

/**
 * server URL 校验（ADR-0293 §2）：`https://`，端口只能是 443（不写端口），不带 fragment 与 userinfo；host 必须是域名，过出网拒绝名单
 *（IP 字面量、localhost、`.local` / `.internal`、metadata、Sigla 自家域、venue 写端点，ADR-0288 §8）。
 * `devLoopbackOrigin` 仅本地开发（`SIGLA_ENV=local`）：指向本机替身 server 的那一个 origin，部署环境永不传。
 */
export function parseCustomMcpUrl(
  raw: string,
  options: { readonly devLoopbackOrigin?: string } = {},
): CustomMcpUrlVerdict {
  const trimmed = raw.trim();
  if (trimmed.length > CUSTOM_MCP_URL_MAX) return { ok: false, error: "too_long" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "invalid_url" };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, error: "credentials_in_url" };
  }
  if (trimmed.includes("#")) return { ok: false, error: "fragment_not_allowed" };
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (options.devLoopbackOrigin !== undefined && parsed.origin === options.devLoopbackOrigin) {
    return { ok: true, url: parsed.toString(), origin: parsed.origin, host };
  }
  if (parsed.protocol !== "https:") return { ok: false, error: "not_https" };
  // WHATWG URL 把显式的 `:443` 规范成空串：写了 443 等于没写，其余端口一律拒
  if (parsed.port !== "") return { ok: false, error: "port_not_allowed" };
  const verdict = checkEgress(parsed.toString(), { allowHosts: [host] });
  if (!verdict.ok) return { ok: false, error: "host_not_allowed" };
  return { ok: true, url: parsed.toString(), origin: parsed.origin, host };
}

/** 从 origin 推一个默认 slug（`https://mcp.linear.app` → `linear`），用不上时退 `server`。 */
export function suggestCustomMcpSlug(host: string, taken: ReadonlySet<string>): string {
  // IP 字面量（只有本地替身会走到这里）不拿某一段数字当名字
  const ipLike = /^[\d.]+$/.test(host) || host.includes(":");
  const labels = host.split(".").filter((label) => !["www", "mcp", "api"].includes(label));
  const core = ipLike ? "server" : labels.length >= 2 ? labels[labels.length - 2] : labels[0];
  const base =
    (core ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, CUSTOM_MCP_SLUG_MAX - 3) || "server";
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${String(suffix)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * 本档允许的自加 server 数（ADR-0298 §5）：权益 `bot.custom_mcp_servers.max`。没有快照 / 快照已过期 / 没有这一项按 free 档 = 1；
 * null（不限）→ Infinity。
 */
export const CUSTOM_MCP_FEATURE_KEY = "bot.custom_mcp_servers.max";
export const CUSTOM_MCP_FREE_MAX = 1;

/** 判档读 DO 的权益快照（ADR-0298 §5：Routine 没有会话时也能判，与托管路由、每日额度同源）。 */
export function customMcpServerLimit(snapshot: EntitlementSnapshot | null, now: Date): number {
  if (snapshot === null || entitlementLapsed(snapshot, now)) return CUSTOM_MCP_FREE_MAX;
  if (!Object.hasOwn(snapshot.features, CUSTOM_MCP_FEATURE_KEY)) return CUSTOM_MCP_FREE_MAX;
  const value = snapshot.features[CUSTOM_MCP_FEATURE_KEY];
  return value === null || value === undefined ? Number.POSITIVE_INFINITY : value;
}

/**
 * 降档超额（ADR-0298 §5）：按所有者选的「保留」优先、其余按添加先后，保留前 `max` 个，其余停用（`plan_limit`）。回停用的 server id。
 */
export function planLimitedServers(
  servers: readonly { readonly connectionId: string; readonly keep: boolean }[],
  max: number,
): ReadonlySet<string> {
  if (servers.length <= max) return new Set();
  const ordered = [...servers.filter((s) => s.keep), ...servers.filter((s) => !s.keep)];
  return new Set(ordered.slice(Math.max(0, max)).map((server) => server.connectionId));
}
