// 新建连接（SIGLA-2392，ADR-0295 §5 mobile，ADR-0335 简化）——overlay `/bot-connect?connector=`，连接详情的「Add another account」
// 与 Telegram（`link`）进入；官方目录首个账号在连接页一键连接，不进这里。一句说明（只要只读权限）→「Continue to <Provider>」开系统
// 认证会话 → 等草稿结果。所有 bot 默认 Read（存进草稿，授权途中 App 被杀回来授予也对）；新账号拿到完成码即用默认别名确认（ADR-0302
// 的完成码仍是唯一凭据），默认别名被拒才出改名步；成功即换到连接详情。所有者关掉会话即删草稿回到本屏。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import { useConnectConnector, useConnectorCatalog } from "@sigla/connectors";
import { CONNECTION_ALIAS_PATTERN } from "@sigla/connectors/shell";

import { MOBILE_CONNECT_AUTH_PORT } from "../../../platform/bot/connectAuthSession";
import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  BottomActionBar,
  Button,
  Field,
  FieldError,
  Header,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  Spinner,
} from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { connectFailureText } from "./connectFailure";
import { LinkConnectorBody } from "./LinkConnectorBody";

export function ConnectConnectorScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const { connector: connectorId = "", relink } = useLocalSearchParams<{
    connector?: string;
    relink?: string;
  }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const connector = useConnectorCatalog(session, demand).data?.find(
    (entry) => entry.connectorId === connectorId,
  );
  const bots = useBots(session, demand).data;
  const flow = useConnectConnector(session, MOBILE_CONNECT_AUTH_PORT, {
    autoConfirm: true,
    onConnected: ({ connectionId, reconnected, alias }) => {
      if (reconnected && alias !== null) {
        notify(i18n._(msg({ message: `Reconnected ${alias}` })), "success");
      } else if (connector !== undefined) {
        const { title } = connector;
        notify(i18n._(msg({ message: `${title} connected` })), "success");
      }
      router.replace({ pathname: "/bot-connection", params: { connection: connectionId } });
    },
  });
  const phase = flow.phase;
  const busy = phase.kind === "starting" || phase.kind === "waiting";
  const [alias, setAlias] = useState<string | null>(null);

  if (connector === undefined || bots === undefined) {
    return (
      <Screen surface="grouped" underHeader testID="bot-connect-screen">
        <Header title={t`Connect`} border={false} />
        <LoadingPanel testID="bot-connect-loading" />
      </Screen>
    );
  }
  // 账号绑定类（Telegram，SIGLA-2400）：一次性 `t.me` 链接，不走认证会话。
  if (connector.method === "link") {
    return (
      <LinkConnectorBody
        session={session}
        connector={connector}
        bots={bots}
        relink={relink === "1"}
      />
    );
  }
  const { provider, title } = connector;
  const allBots = bots.map((bot) => bot.botId);

  if (phase.kind === "confirm") {
    const value = alias ?? phase.defaultAlias;
    const valid = CONNECTION_ALIAS_PATTERN.test(value);
    return (
      <Screen surface="grouped" underHeader testID="bot-connect-screen">
        <Header title={i18n._(msg({ message: `Connect ${title}` }))} border={false} />
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
        >
          <SettingsGroup caption={t`Account`}>
            <SettingsRow testID="bot-connect-account" label={phase.externalAccount} last />
          </SettingsGroup>
          <View className="gap-2">
            <Field
              testID="bot-connect-alias"
              label={t`Name`}
              mono={false}
              value={value}
              maxLength={32}
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setAlias}
            />
            <Text className="px-gutter text-caption text-text-3">
              {t`Your bots use this name to pick the account. Lowercase letters, numbers and dashes.`}
            </Text>
            {phase.aliasError === "alias_taken" ? (
              <FieldError className="px-gutter">{t`Another account already uses this name.`}</FieldError>
            ) : !valid || phase.aliasError === "alias_invalid" ? (
              <FieldError className="px-gutter">
                {t`Use 1–32 lowercase letters, numbers or dashes.`}
              </FieldError>
            ) : null}
          </View>
        </ScrollView>
        <BottomActionBar variant="stack">
          <Button
            testID="bot-connect-confirm"
            size="large"
            full
            disabled={!valid}
            loading={phase.submitting}
            onPress={() => flow.confirm(value === phase.defaultAlias ? undefined : value)}
          >
            {t`Connect`}
          </Button>
          <Button
            testID="bot-connect-cancel"
            size="large"
            variant="ghost"
            full
            onPress={() => {
              flow.cancel();
              router.back();
            }}
          >
            {t`Cancel`}
          </Button>
        </BottomActionBar>
      </Screen>
    );
  }

  return (
    <Screen surface="grouped" underHeader testID="bot-connect-screen">
      <Header title={i18n._(msg({ message: `Connect ${title}` }))} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        <Text className="px-gutter text-body text-text-3">
          {i18n._(
            msg({
              message: `Sigla only asks ${provider} for read access now. Write access is requested later, only if you turn it on for a bot.`,
            }),
          )}
        </Text>
        {phase.kind === "waiting" && (
          <View testID="bot-connect-waiting" className="flex-row items-center gap-2 px-gutter">
            <Spinner />
            <Text className="text-body text-text-3">
              {i18n._(msg({ message: `Waiting for ${provider}…` }))}
            </Text>
          </View>
        )}
        {phase.kind === "failed" && (
          <FieldError testID="bot-connect-error" className="px-gutter">
            {connectFailureText(i18n, phase, provider)}
          </FieldError>
        )}
      </ScrollView>
      <BottomActionBar variant="stack">
        <Button
          testID="bot-connect-continue"
          size="large"
          full
          loading={busy}
          onPress={() => flow.connect(connector.connectorId, allBots)}
        >
          {i18n._(msg({ message: `Continue to ${provider}` }))}
        </Button>
      </BottomActionBar>
    </Screen>
  );
}
