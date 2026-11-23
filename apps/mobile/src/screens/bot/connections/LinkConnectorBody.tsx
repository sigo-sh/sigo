// 账号绑定（ADR-0295 §7，SIGLA-2400）：Telegram 的 mobile 交接——`/bot-connect?connector=telegram` 里 `method = link` 时由本组件渲染。连接前
// 说明（Sigla 的 Telegram bot 只会给你自己发消息；所有 bot 默认 Read，ADR-0335 去掉勾选）→「Open Telegram」要一次性链接并直接
// 打开 Telegram（`t.me` 通用链接，没装 Telegram 落到浏览器）→ 所有者点 Start → 回到 Sigla 即查（App 回前台的 focus 重查 + 2 秒轮询 + 推送）
// → 新 chat：显示那个 Telegram 账号，所有者确认是自己的才连上（SIGLA-2380 review 第 1 条）→ 落成换到连接详情。`relink` = 详情页的「重新连接」：同一个 chat 写回原连接、授予不变，不显示勾选。照稿还原另票，先用 `src/ui` 现有组件。
// Telegram 在点「Open Telegram」之前写明绑定后能在 Telegram 里直接和 bot 对话，并列 ADR-0306 §11 三条披露（SIGLA-2475）。
import { Linking, ScrollView, Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { BotOwnerSession, BotView } from "@sigla/bot";
import {
  useLinkConnection,
  type ConnectorCatalogEntryView,
  type LinkPhase,
} from "@sigla/connectors";
import { TELEGRAM_CONNECTOR_ID } from "@sigla/connectors/shell";

import { notify } from "../../../platform/feedback/feedback";
import {
  BottomActionBar,
  Button,
  FieldError,
  Header,
  Screen,
  SettingsGroup,
  SettingsRow,
  Spinner,
} from "../../../ui";

export function LinkConnectorBody({
  session,
  connector,
  bots,
  relink,
}: {
  readonly session: BotOwnerSession | null | undefined;
  readonly connector: ConnectorCatalogEntryView;
  readonly bots: readonly BotView[];
  readonly relink: boolean;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const { title } = connector;
  const flow = useLinkConnection(session, "mobile", {
    onLink: (url) => void Linking.openURL(url).catch(() => undefined),
    onConnected: ({ connectionId, reconnected }) => {
      notify(
        reconnected
          ? i18n._(msg({ message: `${title} reconnected` }))
          : i18n._(msg({ message: `${title} connected` })),
        "success",
      );
      router.replace({ pathname: "/bot-connection", params: { connection: connectionId } });
    },
  });
  const { phase } = flow;
  const picked = relink ? [] : bots.map((bot) => bot.botId);

  return (
    <Screen surface="grouped" underHeader testID="bot-link-screen">
      <Header title={i18n._(msg({ message: `Connect ${title}` }))} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        <Text className="px-gutter text-body text-text-3">
          {relink
            ? i18n._(
                msg({
                  message: `Open the link in the same ${title} account you connected before. The name and bot access stay the same.`,
                }),
              )
            : i18n._(
                msg({
                  message: `Sigla’s ${title} bot will only ever message you. Bots need Write on this connection before they can send you anything.`,
                }),
              )}
        </Text>
        {connector.connectorId === TELEGRAM_CONNECTOR_ID &&
          (phase.kind === "idle" || phase.kind === "failed") && <TelegramChatNotice />}
        {phase.kind === "waiting" && (
          <View testID="bot-link-waiting" className="gap-2 px-gutter">
            <View className="flex-row items-center gap-2">
              <Spinner />
              <Text className="text-body text-text-3">
                {i18n._(msg({ message: `Waiting for ${title}…` }))}
              </Text>
            </View>
            <Text className="text-caption text-text-3">
              {t`Tap Start in Telegram, then come back. The link works once, for 10 minutes.`}
            </Text>
          </View>
        )}
        {phase.kind === "confirm" && (
          <SettingsGroup caption={i18n._(msg({ message: `${title} account` }))}>
            <SettingsRow
              testID="bot-link-account"
              label={phase.externalAccount}
              sub={t`Only connect if this is your account. If you don’t recognize it, cancel — someone else opened your link.`}
              last
            />
          </SettingsGroup>
        )}
        {phase.kind === "failed" && (
          <FieldError testID="bot-link-error" className="px-gutter">
            <LinkFailureText phase={phase} />
          </FieldError>
        )}
      </ScrollView>
      <BottomActionBar variant="stack">
        {phase.kind === "confirm" ? (
          <>
            <Button
              testID="bot-link-confirm"
              size="large"
              full
              loading={phase.submitting}
              onPress={flow.confirm}
            >
              {t`Connect`}
            </Button>
            <Button
              testID="bot-link-cancel"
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
          </>
        ) : phase.kind === "waiting" ? (
          <>
            <Button
              testID="bot-link-reopen"
              size="large"
              full
              onPress={() => void Linking.openURL(phase.linkUrl).catch(() => undefined)}
            >
              {i18n._(msg({ message: `Open ${title} again` }))}
            </Button>
            <Button
              testID="bot-link-cancel"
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
          </>
        ) : (
          <Button
            testID="bot-link-continue"
            size="large"
            full
            loading={phase.kind === "starting"}
            onPress={() => flow.link(connector.connectorId, picked)}
          >
            {i18n._(msg({ message: `Open ${title}` }))}
          </Button>
        )}
      </BottomActionBar>
    </Screen>
  );
}

/** 绑定前的对话说明与 ADR-0306 §11 三条披露（SIGLA-2475）：Telegram 存对话且非端到端加密、解绑删不掉 Telegram 历史、建议开两步验证。 */
function TelegramChatNotice() {
  const { t } = useLingui();
  const disclosures = [
    t`Telegram keeps your chats on its servers. Chats with bots aren’t end-to-end encrypted.`,
    t`If you disconnect, Sigla can’t delete the chat history in Telegram.`,
    t`Anyone who gets into your Telegram account can talk to your bots. Turn on two-step verification in Telegram.`,
  ];
  return (
    <View testID="bot-link-telegram-notice" className="gap-[8px] px-gutter">
      <Text className="text-body text-foreground">
        {t`Once connected, you can chat with your bots right in Telegram. Each bot gets its own topic.`}
      </Text>
      {disclosures.map((line) => (
        <View key={line} className="flex-row gap-[6px]">
          <Text className="text-caption text-text-3">•</Text>
          <Text className="flex-1 text-caption text-text-3">{line}</Text>
        </View>
      ))}
    </View>
  );
}

function LinkFailureText({ phase }: { readonly phase: Extract<LinkPhase, { kind: "failed" }> }) {
  const { t } = useLingui();
  switch (phase.reason) {
    case "expired":
      return t`The link expired. Please try again.`;
    case "account_taken":
      return t`This Telegram account is already connected to another Sigla account. Disconnect it there first, then try again.`;
    case "limit":
    case "connection_limit":
      return t`You’ve reached the limit for this service. Disconnect an account to add another.`;
    default:
      return t`Couldn’t connect. Please try again.`;
  }
}
