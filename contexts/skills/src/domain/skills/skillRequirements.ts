// Skill 的「需要的连接」（ADR-0307 §2 / §6.1）：`[{ connector, level }]`，只取官方目录 connector 标识；是版本内容字段（改它出新版本、改目录）。
// 只做目录门控：该 bot 在这个 connector 上的授予（任一连接、断开的不算）没达到声明级别时，skill 不进它的目录、`read_skill` 读不到。
// **永不影响授予**：不出授予卡、不触发 `propose_connection_grant`。粒度到 connector 不到 tool；自加 MCP（`mcp_<slug>`）不可声明。

/** 声明级别：`read` = 至少只读授予，`write` = 要读写授予。 */
export const SKILL_REQUIRED_LEVELS = ["read", "write"] as const;
export type SkillRequiredLevel = (typeof SKILL_REQUIRED_LEVELS)[number];

/** bot 在某 connector 上的授予级别（与核心 / connectors 的 `GrantLevel` 同词表；skills 不 import 它们，自持一份）。 */
export type SkillGrantLevel = "off" | SkillRequiredLevel;

export interface SkillRequiredConnection {
  readonly connector: string;
  readonly level: SkillRequiredLevel;
}

/** 一份 skill 至多声明几个 connector。 */
export const SKILL_REQUIRED_CONNECTIONS_MAX = 8;

// 官方目录 connector 标识的形状（`gmail` / `google-calendar` / `hl`）；自加 MCP 的 `mcp_<slug>` 带下划线，形状上就进不来
const CONNECTOR_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONNECTOR_ID_MAX_CHARS = 64;

export type SkillRequiredConnectionIssue = "invalid_connector" | "duplicate_connector" | "too_many";

export function isSkillConnectorId(connector: string): boolean {
  return connector.length <= CONNECTOR_ID_MAX_CHARS && CONNECTOR_ID_PATTERN.test(connector);
}

/** 「需要的连接」的一个可选项（品牌名不进 i18n）。壳用所有者的连接 ∪ 目录项（`ConnectionView` / `ConnectorCatalogItem` 结构化满足）喂 {@link skillConnectorOptions}。 */
export interface SkillConnectorOption {
  readonly connectorId: string;
  readonly title: string;
}

/**
 * 「需要的连接」可选的 connector（SIGLA-2482，§6.1）：所有者已有的连接（含内置 HL）∪ 本环境能连的目录项，按 connector 去重（先到的标题为准）；
 * 自加 MCP（`mcp_<slug>`）不可声明，形状上筛掉（服务端另按官方目录复验）。
 */
export function skillConnectorOptions(
  sources: readonly SkillConnectorOption[],
): SkillConnectorOption[] {
  const byId = new Map<string, string>();
  for (const item of sources) {
    if (isSkillConnectorId(item.connectorId) && !byId.has(item.connectorId)) {
      byId.set(item.connectorId, item.title);
    }
  }
  return [...byId].map(([connectorId, title]) => ({ connectorId, title }));
}

/**
 * 规范化 + 形状校验：去首尾空白、按 connector 码点序排序（hash 与导出稳定）；同一 connector 只许声明一次。是否在官方目录里由所有者 DO
 * 落库前另判（目录只在 Worker 侧有）。
 */
export function normalizeSkillRequiredConnections(raw: readonly SkillRequiredConnection[]): {
  readonly connections: SkillRequiredConnection[];
  readonly issues: readonly {
    readonly code: SkillRequiredConnectionIssue;
    readonly connector?: string;
  }[];
} {
  const issues: { code: SkillRequiredConnectionIssue; connector?: string }[] = [];
  if (raw.length > SKILL_REQUIRED_CONNECTIONS_MAX) issues.push({ code: "too_many" });
  const seen = new Set<string>();
  const connections: SkillRequiredConnection[] = [];
  for (const item of raw) {
    const connector = item.connector.trim();
    if (!isSkillConnectorId(connector)) issues.push({ code: "invalid_connector", connector });
    else if (seen.has(connector)) issues.push({ code: "duplicate_connector", connector });
    seen.add(connector);
    connections.push({ connector, level: item.level });
  }
  connections.sort((a, b) => (a.connector < b.connector ? -1 : a.connector > b.connector ? 1 : 0));
  return { connections, issues };
}

/**
 * 门控判定：每个声明都要在该 bot 的 connector 级授予里达到级别（`write` 授予满足 `read` 声明）。`grants` = connector id → 该 bot 在这个
 * connector 上的最高授予（断开的连接不算，`connectorGrantsOf` 同口径）。
 */
export function skillRequirementsMet(
  required: readonly SkillRequiredConnection[],
  grants: Readonly<Record<string, { readonly level: SkillRequiredLevel }>>,
): boolean {
  return required.every((item) => {
    const granted = grants[item.connector]?.level;
    return granted === "write" || (granted === "read" && item.level === "read");
  });
}
