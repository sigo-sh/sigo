// 某个 bot 对某个连接的级别（SIGLA-2390，ADR-0295 §4 mobile）——overlay `/bot-connection-grant?connection=&bot=`。三个单选项各带
// 一句说明；降级乐观改、失败回滚，升级等服务端落了才打勾（等待中整组停用）。HL 没有确认方式选项（ADR-0290 §3）。连接缺写 scope 时
// 点 Write 就地开系统认证会话补授权（ADR-0290 §4，SIGLA-2394），回调成功才打勾，关掉会话保持原级别。非内置连接在 Write 时多一组
// Own writes（Ask / Auto，SIGLA-2395）：乐观改、失败回滚。
import { ScrollView } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import {
  useConnections,
  useSetConnectionGrant,
  type GrantLevel,
  type WriteMode,
} from "@sigla/connectors";
import { GRANT_LEVELS, WRITE_MODES } from "@sigla/connectors/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  FieldError,
  Header,
  Icon,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  Spinner,
} from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { useConnectionWriteUpgrade } from "../useConnectionWriteUpgrade";
import {
  GRANT_LEVEL_LABELS,
  HL_GRANT_DESCRIPTIONS,
  WRITE_MODE_DESCRIPTIONS,
  WRITE_MODE_LABELS,
} from "./connectionCopy";

export function ConnectionGrantScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const { connection: connectionId = "", bot: botId = "" } = useLocalSearchParams<{
    connection?: string;
    bot?: string;
  }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const connection = useConnections(session, demand).data?.find(
    (item) => item.connectionId === connectionId,
  );
  const bot = useBots(session, demand).data?.find((item) => item.botId === botId);
  const { setGrant, pendingUpgrade } = useSetConnectionGrant(session);
  const writeUpgrade = useConnectionWriteUpgrade(session);
  const grant = connection?.grants.find((item) => item.botId === botId);
  const level = grant?.level;
  const upgrading =
    writeUpgrade.upgrading?.connectionId === connectionId && writeUpgrade.upgrading.botId === botId;
  const busy = pendingUpgrade !== undefined || upgrading;

  const choose = (next: GrantLevel) => {
    if (next === level || connection === undefined) return;
    // 缺写 scope：同一套交接补授权，回调成功授予才落为 Write。
    if (next === "write" && !connection.writeAuthorized) {
      writeUpgrade.upgrade(connection.connectorId, connectionId, botId);
      return;
    }
    setGrant(
      { connectionId, botId, level: next },
      {
        onError: () => notify(t`Couldn’t change this bot’s access. Please try again.`, "error"),
      },
    );
  };

  const chooseWriteMode = (next: WriteMode) => {
    if (next === grant?.writeMode || level !== "write") return;
    setGrant(
      { connectionId, botId, level: "write", writeMode: next },
      { onError: () => notify(t`Couldn’t change this setting. Please try again.`, "error") },
    );
  };

  return (
    <Screen surface="grouped" underHeader testID="bot-connection-grant-screen">
      <Header title={bot?.name ?? t`Access`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        {connection === undefined || level === undefined ? (
          <LoadingPanel testID="bot-connection-grant-loading" />
        ) : (
          <SettingsGroup caption={connection.title}>
            {levelsOf(connection).map((option, index, levels) => {
              const waiting = pendingUpgrade?.level === option || (upgrading && option === "write");
              return (
                <SettingsRow
                  key={option}
                  testID={`bot-connection-grant-${option}`}
                  label={i18n._(GRANT_LEVEL_LABELS[option])}
                  {...(connection.builtin ? { sub: i18n._(HL_GRANT_DESCRIPTIONS[option]) } : {})}
                  control={
                    waiting ? (
                      <Spinner />
                    ) : option === level ? (
                      <Icon name="checkmark" size={17} color={colors.primary} />
                    ) : undefined
                  }
                  accessibilityRole="radio"
                  accessibilityState={{
                    selected: option === level,
                    disabled: busy,
                  }}
                  last={index === levels.length - 1}
                  {...(busy ? {} : { onPress: () => choose(option) })}
                />
              );
            })}
          </SettingsGroup>
        )}
        {/* 授予行提示（ADR-0299 §5 第 4 条）：内容只发给不训练数据的模型，当前自带 key 的模型用不上它；授予照常保存 */}
        {connection?.needsNoTrainingModel === true && level !== undefined && level !== "off" && (
          <SettingsGroup
            caption={t`Needs a model that doesn't train on your data.`}
            footer={t`Your current model can't use this connection. Switch to Sigla's hosted model, or a Claude, OpenAI or OpenRouter model.`}
          >
            <SettingsRow
              testID="bot-connection-grant-no-training"
              label={t`Model settings`}
              chevron
              accessibilityRole="button"
              last
              onPress={() => router.push("/bot-models")}
            />
          </SettingsGroup>
        )}
        {connection !== undefined && !connection.builtin && grant?.level === "write" && (
          <SettingsGroup
            caption={t`Own writes`}
            footer={t`Anything sent to other people is always confirmed.`}
          >
            {WRITE_MODES.map((mode) => (
              <SettingsRow
                key={mode}
                testID={`bot-connection-write-mode-${mode}`}
                label={i18n._(WRITE_MODE_LABELS[mode])}
                sub={i18n._(WRITE_MODE_DESCRIPTIONS[mode])}
                control={
                  mode === grant.writeMode ? (
                    <Icon name="checkmark" size={17} color={colors.primary} />
                  ) : undefined
                }
                accessibilityRole="radio"
                accessibilityState={{ selected: mode === grant.writeMode, disabled: busy }}
                {...(busy ? {} : { onPress: () => chooseWriteMode(mode) })}
              />
            ))}
          </SettingsGroup>
        )}
        {writeUpgrade.failure !== null && (
          <FieldError testID="bot-connection-grant-upgrade-error">
            {writeUpgrade.failure}
          </FieldError>
        )}
      </ScrollView>
    </Screen>
  );
}

/** connector 没有写 tool 时级别只到 Read（ADR-0295 §4）。 */
function levelsOf(connection: { readonly writable: boolean }): readonly GrantLevel[] {
  return GRANT_LEVELS.filter((option) => connection.writable || option !== "write");
}
