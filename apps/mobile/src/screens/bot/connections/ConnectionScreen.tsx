// 连接详情（SIGLA-2390 / SIGLA-2393，ADR-0295 §4 §8）——overlay `/bot-connection?connection=`。头部 + 需处理横幅（`needs_reauth`：一句
// 原因 + 就地 Reconnect，别名与授予保留）+ Bot access（一个 bot 一行，显示当前级别，点进 `/bot-connection-grant` 选级别）+ Details
//（改名 sheet、加另一个账号（ADR-0335 从连接页挪来）、断开确认列出受影响的 bot）。HL：头部「Trading account · Built-in」、Details 换成「Manage delegation」进委托页
//（`/bot-trading`）、没有断开，页脚一句为什么。
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import {
  useConnections,
  useConnectorCatalog,
  useDisconnectConnection,
  type ConnectionView,
} from "@sigla/connectors";
import { isCustomMcpConnectorId, needsAttention } from "@sigla/connectors/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Callout,
  FieldError,
  Header,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  Sheet,
  StatePanel,
  useConfirmDestructive,
} from "../../../ui";
import { ReconnectFailureText } from "../ReconnectFailureText";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { useConnectionReconnect } from "../useConnectionReconnect";
import { useOwnerSessionSheet } from "../useOwnerSessionSheet";
import { GRANT_LEVEL_LABELS } from "./connectionCopy";
import { CustomMcpGroup } from "./custom-mcp/CustomMcpGroup";
import { DriveFilesGroup } from "./DriveFilesGroup";
import { RenameConnectionForm } from "./RenameConnectionForm";

export function ConnectionScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const { connection: connectionId = "" } = useLocalSearchParams<{ connection?: string }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const connections = useConnections(session, demand);
  const bots = useBots(session, demand);
  const connection = connections.data?.find((item) => item.connectionId === connectionId);
  const botName = new Map((bots.data ?? []).map((bot) => [bot.botId, bot.name]));
  // 授予按所有者的 bot 列出；bot 列表还没刷新到的（刚删 / 刚建）先不显示
  const grants = (connection?.grants ?? []).filter((grant) => botName.has(grant.botId));
  const catalogEntry = useConnectorCatalog(session, demand).data?.find(
    (entry) => entry.connectorId === connection?.connectorId,
  );
  const linkMethod = catalogEntry?.method === "link";
  // 同一 connector 再加一个账号（ADR-0335：从连接页列表挪到详情）；到上限不显示。
  const canAddAnother = catalogEntry !== undefined && catalogEntry.connected < catalogEntry.limit;
  const reconnect = useConnectionReconnect(session, {
    connectorId: connection?.connectorId ?? "",
    connectionId: connection?.connectionId ?? "",
    alias: connection?.alias ?? "",
  });
  const rename = useOwnerSessionSheet<ConnectionView>(session);
  const disconnect = useDisconnectConnection(session);
  const confirmDestructive = useConfirmDestructive();

  const confirmDisconnect = (target: ConnectionView) => {
    if (disconnect.isPending) return;
    const label = `${target.title} · ${target.alias}`;
    const affected = target.grants.flatMap((grant) => {
      const name = grant.level === "off" ? undefined : botName.get(grant.botId);
      return name === undefined ? [] : [name];
    });
    const bots = affected.join(", ");
    confirmDestructive({
      title: i18n._(msg({ message: `Disconnect ${label}?` })),
      // 断开即清（ADR-0299 §3，SIGLA-2398）：读到的内容从对话里移除、bot 写的回答保留
      message: `${
        affected.length === 0
          ? t`Sigla deletes the saved sign-in and asks the service to revoke Sigla’s access. No bots use this account.`
          : i18n._(
              msg({
                message: `Sigla deletes the saved sign-in and asks the service to revoke Sigla’s access. These bots lose access: ${ph({ bots })}. Pending confirmations that use this account will fail when approved.`,
              }),
            )
      }\n\n${t`What this account brought into your chats is removed from them. Replies your bots already wrote stay.`}`,
      confirmLabel: t`Disconnect`,
      // mutateAsync：成功后连接被移出列表、本屏改显错误态，逐次 mutate 回调不一定还会触发——后续动作挂在 Promise 上。
      onConfirm: () =>
        void disconnect.mutateAsync(target.connectionId).then(
          () => {
            notify(i18n._(msg({ message: `Disconnected ${label}` })), "success");
            router.back();
          },
          () => notify(t`Couldn’t disconnect. Please try again.`, "error"),
        ),
    });
  };

  return (
    <Screen surface="grouped" underHeader testID="bot-connection-screen">
      <Header title={connection?.title ?? t`Connection`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        {connection === undefined || bots.data === undefined ? (
          connections.isError || bots.isError || connections.data !== undefined ? (
            <StatePanel
              testID="bot-connection-error"
              message={t`Couldn’t load this connection.`}
              onRetry={() => {
                void connections.refetch();
                void bots.refetch();
              }}
            />
          ) : (
            <LoadingPanel testID="bot-connection-loading" />
          )
        ) : (
          <>
            <View className="gap-[2px] px-gutter">
              <Text className="text-title font-semibold text-foreground">{connection.title}</Text>
              <Text testID="bot-connection-subtitle" className="text-label text-text-3">
                {connection.builtin
                  ? t`Trading account · Built-in`
                  : isCustomMcpConnectorId(connection.connectorId)
                    ? `${t`Custom MCP server`} · ${connection.externalAccount ?? ""}`
                    : `${connection.alias} · ${connection.externalAccount ?? ""}`}
              </Text>
            </View>
            {needsAttention(connection) && (
              <Callout
                tone="warning"
                title={t`Reconnect needed`}
                testID="bot-connection-reauth-banner"
                action={
                  linkMethod
                    ? {
                        // 账号绑定类（Telegram）：再走一次绑定链接，同一个 chat 写回原连接（SIGLA-2400）
                        label: t`Connect again`,
                        onPress: () =>
                          router.push({
                            pathname: "/bot-connect",
                            params: { connector: connection.connectorId, relink: "1" },
                          }),
                        testID: "bot-connection-relink-button",
                      }
                    : {
                        label: reconnect.label,
                        loading: reconnect.busy,
                        onPress: reconnect.reconnect,
                        testID: "bot-connection-reconnect-button",
                      }
                }
                footer={
                  reconnect.phase.kind === "failed" ? (
                    <FieldError testID="bot-connection-reconnect-error">
                      <ReconnectFailureText phase={reconnect.phase} />
                    </FieldError>
                  ) : undefined
                }
              >
                {i18n._(
                  msg({
                    message: `${ph({ title: connection.title })} stopped accepting Sigla’s access. Reconnect to keep using it. The name and bot access stay the same.`,
                  }),
                )}
              </Callout>
            )}
            <SettingsGroup caption={t`Bot access`}>
              {grants.map((grant, index) => (
                <SettingsRow
                  key={grant.botId}
                  testID={`bot-connection-grant-${grant.botId}`}
                  label={botName.get(grant.botId) ?? ""}
                  value={i18n._(GRANT_LEVEL_LABELS[grant.level])}
                  chevron
                  accessibilityRole="button"
                  last={index === grants.length - 1}
                  onPress={() =>
                    router.push({
                      pathname: "/bot-connection-grant",
                      params: { connection: connection.connectionId, bot: grant.botId },
                    })
                  }
                />
              ))}
            </SettingsGroup>
            {isCustomMcpConnectorId(connection.connectorId) && (
              <CustomMcpGroup session={session} connectionId={connection.connectionId} />
            )}
            {connection.files !== null && (
              <DriveFilesGroup session={session} connection={connection} files={connection.files} />
            )}
            {!connection.builtin && (
              <SettingsGroup caption={t`Details`}>
                {/* 自加 MCP 的名字就是 tool 前缀 `mcp_<name>__`（添加时定），不在这里改 */}
                {!isCustomMcpConnectorId(connection.connectorId) && (
                  <SettingsRow
                    testID="bot-connection-rename"
                    label={t`Name`}
                    sub={t`Bots see the new name from their next message.`}
                    value={connection.alias}
                    chevron
                    accessibilityRole="button"
                    onPress={() => void rename.present(connection)}
                  />
                )}
                {canAddAnother && !isCustomMcpConnectorId(connection.connectorId) && (
                  <SettingsRow
                    testID={`bot-connect-another-${connection.connectorId}`}
                    label={t`Add another account`}
                    chevron
                    accessibilityRole="button"
                    onPress={() =>
                      router.push({
                        pathname: "/bot-connect",
                        params: { connector: connection.connectorId },
                      })
                    }
                  />
                )}
                <SettingsRow
                  testID="bot-connection-disconnect"
                  label={t`Disconnect`}
                  destructive
                  accessibilityRole="button"
                  last
                  onPress={() => confirmDisconnect(connection)}
                />
              </SettingsGroup>
            )}
            {connection.builtin && (
              <SettingsGroup
                caption={t`Details`}
                footer={t`Hyperliquid is your trading account and can’t be disconnected. Set a bot to Off to hide its trading tools.`}
              >
                <SettingsRow
                  testID="bot-connection-manage-delegation"
                  label={t`Manage delegation`}
                  chevron
                  accessibilityRole="button"
                  last
                  onPress={() => router.push("/bot-trading")}
                />
              </SettingsGroup>
            )}
          </>
        )}
      </ScrollView>
      <Sheet controller={rename.controller} testID="bot-connection-rename-sheet">
        {rename.subject !== null && (
          <RenameConnectionForm
            session={session}
            connection={rename.subject}
            onDone={() => rename.controller.confirm()}
          />
        )}
      </Sheet>
    </Screen>
  );
}
