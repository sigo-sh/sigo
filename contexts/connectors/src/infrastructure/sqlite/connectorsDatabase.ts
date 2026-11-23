import { migrateNamespaces, type OwnerStorage } from "@sigla/do-sqlite";

import type {
  ConnectorApprovalReadPort,
  ConnectorAuditPort,
  ConnectorBotDirectoryPort,
} from "../../domain/connectorsHostPorts";
import { CONNECTORS_MIGRATIONS } from "./migrationSets";
import { ConnectionDraftRepository } from "./repositories/connections/ConnectionDraftRepository";
import { ConnectionRepository } from "./repositories/connections/ConnectionRepository";
import { ConnectionSecretRepository } from "./repositories/connections/ConnectionSecretRepository";
import { ConnectorToolCallRepository } from "./repositories/connections/ConnectorToolCallRepository";
import { CustomMcpRepository } from "./repositories/connections/CustomMcpRepository";
import { DriveFileRepository } from "./repositories/connections/DriveFileRepository";
import { ExternalWriteExecutionRepository } from "./repositories/connections/ExternalWriteExecutionRepository";
import { McpClientRegistrationRepository } from "./repositories/connections/McpClientRegistrationRepository";
import { McpOAuthPendingRepository } from "./repositories/connections/McpOAuthPendingRepository";
import type { RepositoryContext } from "./repositories/context";

/** connectors 自有表的 repository（`conn_` 前缀，ADR-0327 §4）。所有者 DO 的组合根把它并进自己的库。 */
export interface ConnectorsRepositories {
  readonly connections: ConnectionRepository;
  readonly connectionSecrets: ConnectionSecretRepository;
  readonly connectionDrafts: ConnectionDraftRepository;
  /** 对外写的执行账本（SIGLA-2394）。 */
  readonly externalWrites: ExternalWriteExecutionRepository;
  /** 远端 MCP 的 DCR 注册（SIGLA-2399）。 */
  readonly mcpClients: McpClientRegistrationRepository;
  /** 新加 OAuth 自加 MCP 的授权草稿暂存的密封 URL（SIGLA-2406）。 */
  readonly mcpOAuthPending: McpOAuthPendingRepository;
  /** 所有者自加的远端 MCP server：冻结快照与叠加层（SIGLA-2405）。 */
  readonly customMcp: CustomMcpRepository;
  /** Google Drive 连接的文件清单与 Picker 会话（SIGLA-2401）。 */
  readonly driveFiles: DriveFileRepository;
  /** 非 venue connector tool 调用的出处账（SIGLA-2398）：过期 / 断开换占位与每日调用上限。 */
  readonly connectorCalls: ConnectorToolCallRepository;
}

/**
 * 用例服务看到的库：自有 repository + 三个由核心实现的端口（Bot 名单、审计落点、审批读面）。核心的 `ConnectorsDb`
 * 结构上满足它，组合根直接传。
 */
export interface ConnectorsDb extends ConnectorsRepositories {
  readonly bots: ConnectorBotDirectoryPort;
  readonly audit: ConnectorAuditPort;
  readonly approvals: ConnectorApprovalReadPort;
}

export interface ConnectorsDatabaseOptions {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** 在一份已迁移（含 {@link CONNECTORS_MIGRATIONS}）的存储上装配 repository。 */
export function createConnectorsRepositories(
  storage: OwnerStorage,
  options: ConnectorsDatabaseOptions = {},
): ConnectorsRepositories {
  const ctx: RepositoryContext = {
    storage,
    now: options.now ?? (() => new Date()),
    newId: options.newId ?? (() => crypto.randomUUID()),
  };
  return {
    connections: new ConnectionRepository(ctx),
    connectionSecrets: new ConnectionSecretRepository(ctx),
    connectionDrafts: new ConnectionDraftRepository(ctx),
    externalWrites: new ExternalWriteExecutionRepository(ctx),
    mcpClients: new McpClientRegistrationRepository(ctx),
    mcpOAuthPending: new McpOAuthPendingRepository(ctx),
    customMcp: new CustomMcpRepository(ctx),
    driveFiles: new DriveFileRepository(ctx),
    connectorCalls: new ConnectorToolCallRepository(ctx),
  };
}

/** 只迁本 context 的集再开库：单 context 的测试与脚手架入口。所有者 DO 的迁移集由组合根统一组合，不走这里。 */
export function openConnectorsDatabase(
  storage: OwnerStorage,
  options: ConnectorsDatabaseOptions = {},
): ConnectorsRepositories {
  migrateNamespaces(storage, [CONNECTORS_MIGRATIONS], options.now ?? (() => new Date()));
  return createConnectorsRepositories(storage, options);
}
