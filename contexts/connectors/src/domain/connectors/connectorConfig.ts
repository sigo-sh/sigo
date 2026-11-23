import { z } from "zod";

import { MAX_CONNECTIONS_PER_CONNECTOR } from "../connections/connectionDraft";
import { DEFAULT_MONEY_LOCK_RULES, type MoneyLockRules } from "./custom-mcp/customMcpReview";

// KV `BOT_CONFIG.connectors`（SIGLA-2391，ADR-0288 §8）：connector 出网的令牌桶，按（所有者, connector）各一只；每个 connector 的
// 连接数上限（SIGLA-2393，ADR-0294 §8）；自有写自动执行的两个上限（SIGLA-2395，ADR-0290 §5 / ADR-0292 §6）。读失败 / 缺键 /
// 形状不对用缺省值。形状 `{ v: 1, rateLimit?: { burst, perMinute }, maxConnectionsPerConnector?, autoOwnWritesPerDay?,
// taintedAutoOwnWritesPerRun? }`，多余键放过（发布闸等以后的键同处）。

export const DEFAULT_CONNECTOR_RATE_LIMIT = { burst: 20, perMinute: 60 } as const;

export interface ConnectorRateLimit {
  readonly burst: number;
  readonly perMinute: number;
}

const ConnectorsConfigSchema = z.looseObject({
  v: z.literal(1),
  rateLimit: z
    .strictObject({ burst: z.int().min(1).max(1_000), perMinute: z.int().min(1).max(6_000) })
    .optional(),
  maxConnectionsPerConnector: z.int().min(1).max(20).optional(),
  autoOwnWritesPerDay: z.int().min(0).max(10_000).optional(),
  taintedAutoOwnWritesPerRun: z.int().min(0).max(100).optional(),
  // connector 内容留存天数（ADR-0299 §2，SIGLA-2398）：只许调短，超过缺省按缺省
  contentTtlDays: z.int().min(1).max(365).optional(),
  // 每所有者每 connector 每 UTC 日调用上限（ADR-0298 §2）：缺省值与按 connector 覆盖
  dailyCallsPerOwner: z.int().min(1).max(100_000).optional(),
  dailyCallsPerOwnerByConnector: z.record(z.string(), z.int().min(1).max(100_000)).optional(),
  // 自加 MCP（ADR-0293 §1 / §3，ADR-0298 §5）：每 server 启用 tool 上限（不分档）、资金锁关键词与域名名单（给了即整表替换）
  customMcp: z
    .looseObject({
      maxEnabledToolsPerServer: z.int().min(1).max(200).optional(),
      moneyKeywords: z.array(z.string().min(1).max(64)).max(500).optional(),
      moneyDomains: z.array(z.string().min(1).max(253)).max(2000).optional(),
    })
    .optional(),
});

/** 每个自加 server 启用 tool 上限缺省值（ADR-0293 §1）。 */
export const DEFAULT_CUSTOM_MCP_MAX_ENABLED_TOOLS = 40;

export interface CustomMcpConfig {
  readonly maxEnabledToolsPerServer: number;
  readonly money: MoneyLockRules;
}

/** 自加 MCP 的运维配置（读失败 / 缺键 / 形状不对用缺省）。 */
export function customMcpConfigOf(raw: unknown): CustomMcpConfig {
  const parsed = ConnectorsConfigSchema.safeParse(raw);
  const config = parsed.success ? parsed.data.customMcp : undefined;
  return {
    maxEnabledToolsPerServer:
      config?.maxEnabledToolsPerServer ?? DEFAULT_CUSTOM_MCP_MAX_ENABLED_TOOLS,
    money: {
      keywords: config?.moneyKeywords ?? DEFAULT_MONEY_LOCK_RULES.keywords,
      domains: config?.moneyDomains ?? DEFAULT_MONEY_LOCK_RULES.domains,
    },
  };
}

/** 每所有者每 connector 每 UTC 日调用上限缺省值（ADR-0298 §2）。 */
export const DEFAULT_CONNECTOR_DAILY_CALLS = 2000;

export interface ConnectorRetentionConfig {
  /** KV 的留存天数（未设为 undefined；只许调短由 `connectorContentTtlMs` 收口）。 */
  readonly contentTtlDays: number | undefined;
  /** connector id → 当日调用上限。 */
  readonly dailyCallsOf: (connectorId: string) => number;
}

/** 每个（bot, 连接）每天（UTC）自动执行的自有写上限缺省值（ADR-0290 §5）。到上限转人审，不拒。 */
export const DEFAULT_AUTO_OWN_WRITES_PER_DAY = 100;
/** 一个污染 Run 里自动执行的自有写上限缺省值（ADR-0292 §6）。 */
export const DEFAULT_TAINTED_AUTO_OWN_WRITES_PER_RUN = 10;

export interface AutoOwnWriteLimits {
  readonly perDay: number;
  readonly taintedPerRun: number;
}

export function connectorRateLimitOf(raw: unknown): ConnectorRateLimit {
  const parsed = ConnectorsConfigSchema.safeParse(raw);
  return parsed.success && parsed.data.rateLimit !== undefined
    ? parsed.data.rateLimit
    : DEFAULT_CONNECTOR_RATE_LIMIT;
}

/** 每个 connector 的连接数上限（缺省 5）。 */
export function maxConnectionsOf(raw: unknown): number {
  const parsed = ConnectorsConfigSchema.safeParse(raw);
  return parsed.success && parsed.data.maxConnectionsPerConnector !== undefined
    ? parsed.data.maxConnectionsPerConnector
    : MAX_CONNECTIONS_PER_CONNECTOR;
}

/** 自有写自动执行的两个上限（缺省 100 / 天、10 / 污染 Run）；0 = 不自动。 */
export function autoOwnWriteLimitsOf(raw: unknown): AutoOwnWriteLimits {
  const parsed = ConnectorsConfigSchema.safeParse(raw);
  return {
    perDay:
      (parsed.success ? parsed.data.autoOwnWritesPerDay : undefined) ??
      DEFAULT_AUTO_OWN_WRITES_PER_DAY,
    taintedPerRun:
      (parsed.success ? parsed.data.taintedAutoOwnWritesPerRun : undefined) ??
      DEFAULT_TAINTED_AUTO_OWN_WRITES_PER_RUN,
  };
}

/** 留存天数与每日调用上限（读失败 / 缺键 / 形状不对用缺省）。 */
export function connectorRetentionConfigOf(raw: unknown): ConnectorRetentionConfig {
  const parsed = ConnectorsConfigSchema.safeParse(raw);
  const data = parsed.success ? parsed.data : undefined;
  return {
    contentTtlDays: data?.contentTtlDays,
    dailyCallsOf: (connectorId) =>
      (data?.dailyCallsPerOwnerByConnector !== undefined &&
      Object.hasOwn(data.dailyCallsPerOwnerByConnector, connectorId)
        ? data.dailyCallsPerOwnerByConnector[connectorId]
        : undefined) ??
      data?.dailyCallsPerOwner ??
      DEFAULT_CONNECTOR_DAILY_CALLS,
  };
}
