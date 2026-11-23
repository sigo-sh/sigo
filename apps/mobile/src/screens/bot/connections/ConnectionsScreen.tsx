// 连接页（SIGLA-2390 / SIGLA-2392 / SIGLA-2393，ADR-0295 §1–§3，ADR-0335 简化）——overlay `/bot-connections`，设置根页的一级
//「Connections」行与 Bot 设置进入。所有者级中枢，两组：Connected（HL 恒第一；同一 connector 多个连接时行名写「connector · 别名」；要
// 重新授权的行带红点，不另起 Needs attention 组）/ Add（还没连过的官方目录 connector + 自加 MCP）。点连接行进详情 `/bot-connection`
//（按 bot 授予、改名、断开、加另一个账号都在那里）；Add 行的 Connect 当场开授权（一键连接：所有 bot 默认 Read、默认别名，不出说明页与
// 确认步），成功留在本页、该 connector 挪进 Connected。Telegram（`link`）仍进 `/bot-connect` 拿绑定链接。
import { useState } from "react";
import { ScrollView } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import {
  useConnectConnector,
  useConnections,
  useConnectorCatalog,
  useCustomMcpServers,
  type ConnectionView,
  type ConnectorCatalogEntryView,
} from "@sigla/connectors";
import { connectionGroups, isCustomMcpConnectorId, needsAttention } from "@sigla/connectors/shell";

import { MOBILE_CONNECT_AUTH_PORT } from "../../../platform/bot/connectAuthSession";
import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Button,
  Callout,
  FieldError,
  Header,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  Sheet,
  StatePanel,
} from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { useOwnerSessionSheet } from "../useOwnerSessionSheet";
import { connectFailureText } from "./connectFailure";
import { ConnectorLogo } from "./ConnectorLogo";
import { CustomMcpKeepForm } from "./custom-mcp/CustomMcpKeepForm";

export function ConnectionsScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const connections = useConnections(session, demand);
  const catalog = useConnectorCatalog(session, demand).data ?? [];
  const list = connections.data;
  const groups = list === undefined ? [] : connectionGroups(list);
  const unconnected = catalog.filter(
    (entry) => !groups.some((group) => group.connectorId === entry.connectorId),
  );
  const bots = useBots(session, demand).data;
  // 正在连的 connector 品牌名：成功提示用（回调只带连接 id）。
  const [connectingTitle, setConnectingTitle] = useState<string | null>(null);
  const flow = useConnectConnector(session, MOBILE_CONNECT_AUTH_PORT, {
    autoConfirm: true,
    onConnected: () => {
      if (connectingTitle === null) return;
      const title = connectingTitle;
      notify(i18n._(msg({ message: `${title} connected` })), "success");
    },
  });
  const phase = flow.phase;
  const busyConnector =
    phase.kind === "starting" || phase.kind === "waiting" ? phase.connectorId : null;
  const failed = phase.kind === "failed" ? phase : null;
  const failedEntry =
    failed === null ? undefined : catalog.find((item) => item.connectorId === failed.connectorId);
  const open = (connectionId: string) =>
    router.push({ pathname: "/bot-connection", params: { connection: connectionId } });
  // 一键连接（ADR-0335）：授予所有 bot Read；Telegram 要拿绑定链接，仍进连接屏。
  const connect = (entry: ConnectorCatalogEntryView) => {
    if (entry.method === "link") {
      router.push({ pathname: "/bot-connect", params: { connector: entry.connectorId } });
      return;
    }
    setConnectingTitle(entry.title);
    flow.connect(entry.connectorId, bots?.map((bot) => bot.botId) ?? []);
  };
  const customMcp = useCustomMcpServers(session, demand).data;
  const keepSheet = useOwnerSessionSheet<null>(session);
  const mcpFull =
    customMcp !== undefined && customMcp.max !== null && customMcp.used >= customMcp.max;
  const mcpPaused = customMcp?.servers.some((server) => server.planLimited) ?? false;
  const mcpServer = (connectionId: string) =>
    customMcp?.servers.find((server) => server.connectionId === connectionId);
  const subOf = (connection: ConnectionView) => {
    if (connection.builtin) return t`Trading account`;
    const server = mcpServer(connection.connectionId);
    if (server?.planLimited === true) return t`Paused`;
    if (server?.status === "needs_review") return t`Review needed`;
    return isCustomMcpConnectorId(connection.connectorId)
      ? `${t`Custom MCP server`} · ${connection.alias}`
      : (connection.externalAccount ?? connection.alias);
  };

  return (
    <Screen surface="grouped" underHeader testID="bot-connections-screen">
      <Header title={t`Connectors`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        {list === undefined ? (
          connections.isError ? (
            <StatePanel
              testID="bot-connections-error"
              message={t`Couldn’t load your connections.`}
              onRetry={() => void connections.refetch()}
            />
          ) : (
            <LoadingPanel testID="bot-connections-loading" />
          )
        ) : (
          <>
            <SettingsGroup
              caption={t`Connected`}
              footer={t`Accounts your bots can use. Open one to choose what each bot can do with it.`}
            >
              {groups.flatMap((group, groupIndex) => {
                const lastGroup = groupIndex === groups.length - 1;
                return group.connections.map((connection, index) => (
                  <SettingsRow
                    key={connection.connectionId}
                    testID={`bot-connections-row-${connection.connectionId}`}
                    leading={
                      <ConnectorLogo
                        connectorId={connection.connectorId}
                        title={connection.title}
                      />
                    }
                    label={
                      group.connections.length > 1
                        ? `${connection.title} · ${connection.alias}`
                        : connection.title
                    }
                    sub={needsAttention(connection) ? t`Reconnect needed` : subOf(connection)}
                    dot={needsAttention(connection)}
                    chevron
                    accessibilityRole="button"
                    last={lastGroup && index === group.connections.length - 1}
                    onPress={() => open(connection.connectionId)}
                  />
                ));
              })}
            </SettingsGroup>
          </>
        )}
        {customMcp !== undefined && mcpPaused && (
          <Callout
            tone="warning"
            title={t`Some MCP servers are paused`}
            testID="custom-mcp-over-limit"
            action={{
              label: t`Choose servers`,
              onPress: () => void keepSheet.present(null),
              testID: "custom-mcp-choose-keep",
            }}
          >
            {i18n._(
              msg({
                message: `Your plan includes ${ph({ max: customMcp.max ?? customMcp.used })} custom MCP server(s). Upgrade to use all of them again, or choose which to keep.`,
              }),
            )}
          </Callout>
        )}
        {list !== undefined && (unconnected.length > 0 || customMcp !== undefined) && (
          <SettingsGroup caption={t`Add`}>
            {unconnected.map((connector, index) => (
              <SettingsRow
                key={connector.connectorId}
                testID={`bot-connect-row-${connector.connectorId}`}
                leading={
                  <ConnectorLogo connectorId={connector.connectorId} title={connector.title} />
                }
                label={connector.title}
                control={
                  <Button
                    testID={`bot-connect-${connector.connectorId}`}
                    size="small"
                    variant="secondary"
                    loading={busyConnector === connector.connectorId}
                    disabled={
                      bots === undefined ||
                      (busyConnector !== null && busyConnector !== connector.connectorId)
                    }
                    onPress={() => connect(connector)}
                  >
                    {t`Connect`}
                  </Button>
                }
                last={customMcp === undefined && index === unconnected.length - 1}
              />
            ))}
            {customMcp !== undefined && (
              <SettingsRow
                testID="custom-mcp-add"
                leading={<ConnectorLogo kind="custom-mcp" />}
                label={t`Custom MCP server`}
                sub={
                  customMcp.max === null
                    ? i18n._(msg({ message: `${ph({ used: customMcp.used })} added` }))
                    : mcpFull
                      ? i18n._(
                          msg({
                            message: `${ph({ used: customMcp.used })} of ${ph({ max: customMcp.max })} · Upgrade to Pro to add more.`,
                          }),
                        )
                      : i18n._(
                          msg({
                            message: `${ph({ used: customMcp.used })} of ${ph({ max: customMcp.max })}`,
                          }),
                        )
                }
                chevron={!mcpFull}
                accessibilityRole="button"
                accessibilityState={{ disabled: mcpFull }}
                last
                {...(mcpFull ? {} : { onPress: () => router.push("/bot-mcp-add") })}
              />
            )}
          </SettingsGroup>
        )}
        {failed !== null && failedEntry !== undefined && (
          <FieldError testID="bot-connect-error" className="px-gutter">
            {connectFailureText(i18n, failed, failedEntry.provider)}
          </FieldError>
        )}
      </ScrollView>
      <Sheet controller={keepSheet.controller} testID="custom-mcp-keep-sheet">
        {customMcp !== undefined && (
          <CustomMcpKeepForm
            session={session}
            servers={customMcp}
            onDone={() => keepSheet.controller.confirm()}
          />
        )}
      </Sheet>
    </Screen>
  );
}
