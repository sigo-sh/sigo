import type { ConnectorGrants, TaintSource } from "@sigla/agent-tooling";
import { connectorGrantsOf } from "@sigla/connectors/server";

import type { OwnerStores } from "./ownerStores";
import type { ConnectionPromptEntry } from "./systemPrompt";
import { BOT_TOOL_REGISTRATIONS, botToolRegistry } from "./toolPacks";

// 某个 bot 此刻的连接授予（SIGLA-2390，ADR-0290 §3）：tool 暴露的门、系统提示的连接名单、「连接」页的品牌名都从这里取，逐次现读
//（授予改了下一次模型调用即生效）。

const CONNECTOR_TITLES = new Map(
  BOT_TOOL_REGISTRATIONS.flatMap((registration) =>
    "title" in registration ? [[registration.id, registration.title] as const] : [],
  ),
);

/** connector 品牌名（清单 `title`）；没登记的（下线的 connector）回 id 本身。 */
export function connectorTitle(connectorId: string): string {
  return CONNECTOR_TITLES.get(connectorId) ?? connectorId;
}

/**
 * 官方目录里的 connector 吗（清单里登记了品牌名的；所有者自加 MCP 不在静态清单里）：skill 的「需要的连接」只取这些标识（ADR-0307 §6.1）。
 */
export function isOfficialConnector(connectorId: string): boolean {
  return CONNECTOR_TITLES.has(connectorId);
}

const WRITABLE_CONNECTORS = new Set(
  BOT_TOOL_REGISTRATIONS.flatMap((registration) =>
    "kind" in registration && registration.tools.some((tool) => tool.facts.effect !== "read")
      ? [registration.id]
      : [],
  ),
);

/** 内容是不可训练内容的 connector（清单 `dataUse: "no_training"`，ADR-0299 §5；v1 = Google Workspace）。 */
const NO_TRAINING_CONNECTORS: ReadonlySet<string> = new Set(
  BOT_TOOL_REGISTRATIONS.flatMap((registration) =>
    "dataUse" in registration && registration.dataUse === "no_training" ? [registration.id] : [],
  ),
);

/** connector 的内容是不可训练内容吗（清单 `dataUse`）。 */
export function connectorNoTraining(connectorId: string): boolean {
  return NO_TRAINING_CONNECTORS.has(connectorId);
}

let noTrainingToolNamesCache: readonly string[] | undefined;
/** `no_training` connector 的全部 tool 名（读过不可训练内容的 Run 按 tool 调用判，SIGLA-2397）；首次用到时才算（启动不建注册表）。 */
export function noTrainingToolNames(): readonly string[] {
  noTrainingToolNamesCache ??= botToolRegistry().names.filter((name) =>
    NO_TRAINING_CONNECTORS.has(botToolRegistry().registrationOf(name) ?? ""),
  );
  return noTrainingToolNamesCache;
}

/** 这个 tool 属于 `no_training` connector（投影兜底按它换占位）。 */
export function isNoTrainingTool(name: string): boolean {
  const connector = botToolRegistry().registrationOf(name);
  return connector !== undefined && NO_TRAINING_CONNECTORS.has(connector);
}

let noTrainingToolsByConnectorCache: ReadonlyMap<string, readonly string[]> | undefined;
/** `no_training` connector → 它的 tool 名（上下文含不可训练内容时按 connector 判来源，ADR-0300 §4）；同上惰性。 */
export function noTrainingToolsByConnector(): ReadonlyMap<string, readonly string[]> {
  noTrainingToolsByConnectorCache ??= new Map(
    [...NO_TRAINING_CONNECTORS].map((connector) => [
      connector,
      noTrainingToolNames().filter((name) => botToolRegistry().registrationOf(name) === connector),
    ]),
  );
  return noTrainingToolsByConnectorCache;
}

/** 这组污染来源里第一个 `no_training` connector（没有 → null）。 */
export function noTrainingConnectorIn(sources: readonly TaintSource[]): string | null {
  return (
    sources.find(
      (source) =>
        source.kind === "connector" &&
        source.connector !== undefined &&
        NO_TRAINING_CONNECTORS.has(source.connector),
    )?.connector ?? null
  );
}

/** 污染来源里有 `no_training` connector 的内容：读过它的 Run 的助手正文也是不可训练内容。 */
export function readNoTrainingContent(sources: readonly TaintSource[]): boolean {
  return sources.some(
    (source) =>
      source.kind === "connector" &&
      source.connector !== undefined &&
      NO_TRAINING_CONNECTORS.has(source.connector),
  );
}

/**
 * 这个 bot 要不可训练内容吗（ADR-0299 §5 第 1 条）：在任一 `no_training` connector 的未断开连接上有 read 及以上授予。托管据此按 bot 粘到
 * `no_training` 路由。
 */
export function botNeedsNoTraining(db: OwnerStores, botId: string): boolean {
  const connections = new Map(
    db.connections.list().map((connection) => [connection.connectionId, connection]),
  );
  return db.connections.grantsForBot(botId).some((grant) => {
    const connection = connections.get(grant.connectionId);
    return (
      grant.level !== "off" &&
      connection !== undefined &&
      connection.status !== "disconnected" &&
      NO_TRAINING_CONNECTORS.has(connection.connectorId)
    );
  });
}

/** connector 有没有写 tool：没有时授予只到 Read（ADR-0295 §4）。 */
export function connectorWritable(connectorId: string): boolean {
  return WRITABLE_CONNECTORS.has(connectorId);
}

/**
 * tool 暴露的门。`closed` = 发布闸关着的 connector（不暴露）；`noTrainingModel` = 这次用的是不是不训练的模型：不是时 `no_training` connector 的 tool 不进 tool 集（常驻与延迟都不进，
 * ADR-0299 §5 第 2 条）。缺省 true（不知道模型的地方不收窄，执行侧由 `beforeToolCall` 只放本 step 可调的）。
 */
export function botConnectorGrants(
  db: OwnerStores,
  botId: string,
  options: {
    /** 发布闸关着的 connector（SIGLA-2402）：tool 一律不暴露（常驻、延迟、`tool_search` 名单都不进）。 */
    readonly closed: ReadonlySet<string>;
    readonly noTrainingModel?: boolean;
  },
): ConnectorGrants {
  const grants = connectorGrantsOf(db.connections.list(), db.connections.grantsForBot(botId));
  const noTrainingModel = options.noTrainingModel ?? true;
  return Object.fromEntries(
    Object.entries(grants).filter(
      ([connector]) =>
        !options.closed.has(connector) &&
        (noTrainingModel || !NO_TRAINING_CONNECTORS.has(connector)),
    ),
  );
}

/**
 * 系统提示的连接名单：只列授予了的、未断开的，HL 第一（ADR-0294 §4）。`noTrainingModel` 为 false 时 `no_training` connector 的连接照列，
 * 但标出「当前模型用不了」（ADR-0299 §5 第 4 条：被问到时如实说明）。
 */
export function botConnectionPrompt(
  db: OwnerStores,
  botId: string,
  noTrainingModel: boolean,
  /** 发布闸关着的 connector：它的连接不进名单（tool 也不暴露，SIGLA-2402）。 */
  closed: ReadonlySet<string>,
): ConnectionPromptEntry[] {
  const grants = new Map(
    db.connections.grantsForBot(botId).map((grant) => [grant.connectionId, grant]),
  );
  return db.connections.list().flatMap((connection) => {
    const grant = grants.get(connection.connectionId);
    const level = grant?.level;
    if (
      level === undefined ||
      level === "off" ||
      connection.status === "disconnected" ||
      closed.has(connection.connectorId)
    ) {
      return [];
    }
    return [
      {
        alias: connection.alias,
        connectorId: connection.connectorId,
        title: connectorTitle(connection.connectorId),
        externalAccount: connection.externalAccount,
        level,
        ...(grant?.writeMode === undefined ? {} : { writeMode: grant.writeMode }),
        ...(connectorWritable(connection.connectorId) ? { writable: true } : {}),
        ...(!noTrainingModel && NO_TRAINING_CONNECTORS.has(connection.connectorId)
          ? { needsNoTrainingModel: true }
          : {}),
      },
    ];
  });
}
