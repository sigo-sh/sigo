import {
  chooseConnection,
  connectorContentTtlMs,
  ConnectorProxy,
  connectorProxyTools,
  customMcpServerLimit,
} from "@sigla/connectors/server";

import {
  readAutoOwnWriteLimits,
  readConnectorRateLimit,
  readConnectorReleaseGates,
  readConnectorRetentionConfig,
  readCustomMcpConfig,
  readMaxConnectionsPerConnector,
} from "../../platform/botConfig";
import { alertCatalogDrift } from "../../platform/catalogDrift";
import { readCustomMcpDevLoopbackOrigin } from "../../platform/customMcp";
import { readConnectStateKeys, readGoogleOAuthConfig } from "../../platform/googleOAuth";
import { readKekRing } from "../../platform/modelCredential";
import { readNotionMcpConfig } from "../../platform/notionMcp";
import { readTelegramBotConfig } from "../../platform/telegram";
import { botConnectorGrants } from "../botConnections";
import { ConnectorContentRetention } from "../connectorRetention";
import { OwnerConnectors } from "../ownerConnectors";
import { recordPushOutcome } from "../pushes";
import { SkillThreadCopies } from "../skillThreadCopies";
import type { OwnerKernel } from "./OwnerKernel";

/** connectors 的组合（SIG-143）：连接用例、云电脑连接代理、内容留存、skill 线程副本清除。 */
export function wireConnectors(k: OwnerKernel) {
  const { env } = k;
  const connectors = new OwnerConnectors({
    db: () => k.db,
    ownerId: () => k.ownerId(),
    keks: () => readKekRing(env),
    stateKeys: () => readConnectStateKeys(env),
    environment: () => ({
      google: readGoogleOAuthConfig(env),
      notion: readNotionMcpConfig(env),
      mcpClients: k.db.mcpClients,
      // 不能把全局 fetch 当方法传（Workers 里脱离 this 调用会 Illegal invocation）。
      fetch: (input, init) => fetch(input, init),
      now: () => Date.now(),
    }),
    rateLimit: () => readConnectorRateLimit(env.BOT_CONFIG),
    maxConnections: () => readMaxConnectionsPerConnector(env.BOT_CONFIG),
    autoOwnWriteLimits: () => readAutoOwnWriteLimits(env.BOT_CONFIG),
    retentionConfig: () => readConnectorRetentionConfig(env.BOT_CONFIG),
    releaseGates: () => readConnectorReleaseGates(env.BOT_CONFIG, env.SIGLA_ENV),
    customMcpConfig: () => readCustomMcpConfig(env.BOT_CONFIG),
    // 判档读 DO 的权益快照（ADR-0298 §5）：Routine 没有会话也能判
    customMcpMax: () => customMcpServerLimit(k.db.entitlement.get(), new Date()),
    customMcpDevLoopbackOrigin: readCustomMcpDevLoopbackOrigin(env),
    notifyMcpServerChanged: async (server) => {
      const outcome = await k.pushes
        .mcpServerChangedNotice(server.connectionId, new Date().toISOString())
        .catch(() => "failed" as const);
      recordPushOutcome(k.metrics, outcome, "mcp_server_changed", k.ownerId());
    },
    notifyNeedsReauth: async (connection, title) => {
      const outcome = await k.pushes
        .connectionNeedsReauthNotice(connection.connectionId, title, new Date().toISOString())
        .catch(() => "failed" as const);
      recordPushOutcome(k.metrics, outcome, "connection_needs_reauth", k.ownerId());
    },
    audit: (stage, detail) => k.db.audit.append({ botId: null, approvalId: null, stage, detail }),
    approvals: () => k.approvals,
    // Routine 来源的对外写确认卡（ADR-0290 §6）：卡挂在该 Run 的线程消息上，推送把人叫回来
    routineApproval: async (approval) => {
      const outcome = await k.pushes
        .routineApproval(approval, "external_write")
        .catch(() => "failed" as const);
      recordPushOutcome(k.metrics, outcome, "routine_approval", k.ownerId());
    },
    telegram: () => readTelegramBotConfig(env),
    telegramLinked: (chatId) => k.channel.binding.linked(chatId),
    telegramAccountFree: (chatId) => k.channel.binding.accountFree(chatId),
    telegramUnlinked: (chatId, notify) => k.channel.binding.unlinked(chatId, { notify }),
    telegramBlocked: (chatId) => {
      k.channel.binding.blocked(chatId);
    },
    // 官方目录 MCP 叠加层漂移（ADR-0291 §3.4）：告警运维，不打扰所有者
    catalogDrift: (manifest, drift) => {
      void alertCatalogDrift({
        ownerId: k.ownerId(),
        connectorId: manifest.id,
        drift,
        kv: env.BOT_CONFIG,
        webhook: env.FEISHU_REDLINE_WEBHOOK
          ? { url: env.FEISHU_REDLINE_WEBHOOK, secret: env.FEISHU_REDLINE_SECRET }
          : undefined,
        envName: env.SIGLA_ENV,
      }).catch(() => undefined);
    },
  });
  const skillCopies = new SkillThreadCopies({
    db: () => k.db,
    session: (name, anyMessageId) => k.runtime.retentionSession(name, anyMessageId),
    archive: () => k.runtime.coldArchive,
    threadIndex: () => k.runtime.threadIndex,
  });
  const retention = new ConnectorContentRetention({
    db: () => k.db,
    session: (name, anyMessageId) => k.runtime.retentionSession(name, anyMessageId),
    archive: () => k.runtime.coldArchive,
    threadIndex: () => k.runtime.threadIndex,
    contractOf: (name) => connectors.registry().contract(name),
    ttlMs: async () =>
      connectorContentTtlMs((await readConnectorRetentionConfig(env.BOT_CONFIG)).contentTtlDays),
    now: () => new Date(),
  });
  const connectorProxy = new ConnectorProxy({
    // 与模型的 tool 门同一份授予（发布闸关着的不给）；合格 connector 与只读由 `connectorProxyTools` 收窄。
    tools: (botId) =>
      connectorProxyTools(
        connectors.registry(),
        botConnectorGrants(k.db, botId, { closed: connectors.closedConnectorsNow() }),
      ),
    connectionOf: (botId, connector, args) => {
      const choice = chooseConnection(k.db, botId, connector, args);
      return choice.kind === "chosen"
        ? { connectionId: choice.connection.connectionId, alias: choice.connection.alias }
        : null;
    },
    run: async (request) => {
      const result = await connectors.runTool(request);
      return {
        output: result.output,
        errorCode: result.errorCode,
        taintSources: result.taintSources,
      };
    },
  });
  return { connectors, skillCopies, retention, connectorProxy };
}
