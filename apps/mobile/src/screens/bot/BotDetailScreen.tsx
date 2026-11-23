// bot 资料页（SIGLA-1673，SIGLA-1682 照新稿；设置重构 v2 SIGLA-2072，稿 `mobile-bot-detail`）——overlay `/bot-detail?bot=`，聊天顶栏的名字胶囊进入。
// 只放这个 bot 自己的东西：头像 + 名字（副标题「Tap to change name or look」，点头部开编辑 sheet；无右上 Edit）；
// Routines / Instructions 一组；Alerts 开关（单 bot 静音，SIGLA-1679：静音照常运行、结果照常落进对话，只是不推送）；
// Connections 小节（SIGLA-2390，ADR-0295 §1：这个 bot 对每个连接的级别，点一行进 `/bot-connection-grant` 就地改，与连接详情
// 同一屏同一份数据；全局交易授权关着也照常可改，只多一行说明）；Strategies 区（这个 bot 建的策略，SIGLA-2190）；页底「Delete this bot」。
import { Pressable, ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots, useSetBotMuted, type BotView } from "@sigla/bot";
import { useConnections } from "@sigla/connectors";
import { connectionLabel } from "@sigla/connectors/shell";
import { useBotRoutines } from "@sigla/routines";
import { useDelegations } from "@sigla/trade-execution";
import { currentDelegation } from "@sigla/trade-execution/shell";

import { notify } from "../../platform/feedback/feedback";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../platform/users/userSessionAccess";
import { Card, Header, LoadingPanel, Screen, SettingsRow, StatePanel, Toggle } from "../../ui";
import { BotAvatar } from "./BotAvatar";
import { BotStrategiesSection } from "./BotStrategiesSection";
import { BotFormSheetHost } from "./chat/editor/BotFormSheetHost";
import { useBotFormSheet } from "./chat/editor/useBotFormSheet";
import { useConfirmDeleteBot } from "./chat/editor/useConfirmDeleteBot";
import { GRANT_LEVEL_LABELS } from "./connections/connectionCopy";
import { useBotOwnerSession } from "./useBotOwnerSession";

export function BotDetailScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { bot: botId = "" } = useLocalSearchParams<{ bot?: string }>();
  const session = useBotOwnerSession();
  const bots = useBots(session, useScreenDemand());
  const bot = bots.data?.find((item) => item.botId === botId);
  // 编辑 sheet 归本屏（ADR-0233）：删掉的 bot 连同对话一起没了，原生关闭完成后退回 Bot 列表（栈底的 tab 屏）
  const formSheet = useBotFormSheet(session);
  const edit =
    bot === undefined || session == null
      ? undefined
      : () =>
          void formSheet.present({ session, bot }).then((outcome) => {
            // 存好留在本屏（资料随写回执重拉）；只有删掉才离开
            if (outcome.status === "confirmed" && outcome.value.kind === "deleted")
              router.dismissAll();
          });

  return (
    <Screen surface="grouped" underHeader testID="bot-detail-screen">
      {/* 原生导航栏（SIGLA-1697）：返回归系统；名字与头像已在屏体大字里，栏不再重复标题；改名字 / 头像点屏体头部。 */}
      <Header border={false} />
      {bots.isError ? (
        <StatePanel
          testID="bot-detail-error"
          fill
          tone="short"
          message={t`Couldn’t load your bots. Check your connection and try again.`}
          onRetry={() => void bots.refetch()}
        />
      ) : session === null ? (
        <StatePanel
          testID="bot-detail-signed-out"
          fill
          message={t`Your sign-in has expired. Sign in again to continue.`}
        />
      ) : bots.data === undefined || session === undefined ? (
        <LoadingPanel testID="bot-detail-loading" fill />
      ) : bot === undefined || edit === undefined ? (
        <StatePanel testID="bot-detail-gone" fill message={t`This bot no longer exists.`} />
      ) : (
        <BotDetailBody
          bot={bot}
          session={session}
          onEdit={edit}
          onOpenRoutines={() => router.push({ pathname: "/bot-routines", params: { bot: botId } })}
        />
      )}
      <BotFormSheetHost sheet={formSheet} />
    </Screen>
  );
}

function BotDetailBody({
  bot,
  session,
  onEdit,
  onOpenRoutines,
}: {
  bot: BotView;
  session: UserSessionMetadata;
  onEdit: () => void;
  onOpenRoutines: () => void;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const routines = useBotRoutines(session, bot.botId, demand);
  const delegations = useDelegations(session, demand);
  const setMuted = useSetBotMuted(session);
  const connections = useConnections(session, demand);
  const { confirmDelete } = useConfirmDeleteBot(session);
  // 全局交易授权没开（读到了且无在用 / 在途委托）才挂说明；没读到不挂，免得闪一下
  const tradingOff =
    delegations.data !== undefined &&
    currentDelegation(delegations.data.delegations, "hl", delegations.dataUpdatedAt).phase ===
      "none";
  const setNotifications = (on: boolean) =>
    setMuted.mutate(
      { botId: bot.botId, muted: !on },
      {
        onError: () => notify(t`Couldn’t change alerts for this bot. Please try again.`, "error"),
      },
    );
  const enabledCount = routines.data?.filter((routine) => routine.enabled).length;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[4px]"
    >
      <Pressable
        testID="bot-detail-header"
        accessibilityRole="button"
        accessibilityLabel={t`Edit name and avatar`}
        className="items-center gap-[6px]"
        onPress={onEdit}
      >
        <BotAvatar avatar={bot.avatar} size={112} />
        <Text className="mt-[8px] text-display-sm font-bold text-foreground" numberOfLines={2}>
          {bot.name}
        </Text>
        <Text className="text-label text-text-3">{t`Tap to change name or look`}</Text>
      </Pressable>
      <Card pad="none" className="overflow-hidden">
        <SettingsRow
          testID="bot-detail-routines"
          label={t`Routines`}
          last={false}
          chevron
          {...(enabledCount === undefined
            ? {}
            : {
                value: i18n._(
                  msg({
                    message: `${ph({ count: enabledCount })} on`,
                    context: "bot-routines-enabled",
                  }),
                ),
              })}
          onPress={onOpenRoutines}
        />
        <SettingsRow
          testID="bot-detail-instructions"
          label={t`Instructions`}
          {...(bot.instructions === ""
            ? {}
            : {
                sub: (
                  <Text numberOfLines={2} className="mt-0.5 text-label text-text-3">
                    {bot.instructions}
                  </Text>
                ),
              })}
          chevron
          onPress={onEdit}
        />
      </Card>
      <BotStrategiesSection session={session} botId={bot.botId} demand={demand} />
      <View className="gap-[7px]">
        <Card pad="none" className="overflow-hidden">
          <SettingsRow
            testID="bot-detail-notifications"
            label={t`Alerts`}
            control={
              <Toggle
                testID="bot-detail-notifications-toggle"
                on={!bot.notificationsMuted}
                accessibilityLabel={t`Alerts`}
                onChange={setNotifications}
              />
            }
          />
        </Card>
        <Text className="px-gutter text-label text-text-3">
          {t`When off, results still land in the conversation, just without alerts.`}
        </Text>
      </View>
      <View className="gap-[7px]">
        <Text className="px-gutter text-label text-text-3">{t`Connections`}</Text>
        <Card pad="none" className="overflow-hidden">
          {(connections.data ?? []).map((connection, _index, all) => (
            <SettingsRow
              key={connection.connectionId}
              testID={`bot-detail-connection-${connection.connectionId}`}
              label={connectionLabel(connection, all)}
              value={i18n._(
                GRANT_LEVEL_LABELS[
                  connection.grants.find((grant) => grant.botId === bot.botId)?.level ?? "off"
                ],
              )}
              {...(connection.needsNoTrainingModel &&
              (connection.grants.find((grant) => grant.botId === bot.botId)?.level ?? "off") !==
                "off"
                ? { sub: t`Needs a model that doesn't train on your data.` }
                : {})}
              last={false}
              chevron
              accessibilityRole="button"
              onPress={() =>
                router.push({
                  pathname: "/bot-connection-grant",
                  params: { connection: connection.connectionId, bot: bot.botId },
                })
              }
            />
          ))}
          <SettingsRow
            testID="bot-detail-manage-connections"
            label={t`Manage connectors`}
            chevron
            accessibilityRole="button"
            onPress={() => router.push("/bot-connections")}
          />
        </Card>
        <Text className="px-gutter text-label text-text-3">
          {t`This bot and its routines only get tools from the accounts it can access.`}
        </Text>
        {tradingOff && (
          <Text testID="bot-detail-trading-off" className="px-gutter text-label text-text-3">
            {t`Bot trading is off for this account, so it can read and suggest but not place orders.`}{" "}
            <Text
              testID="bot-detail-trading-settings"
              accessibilityRole="link"
              className="font-medium text-primary"
              onPress={() => router.push("/bot-trading")}
            >
              {t`Bot trading settings`}
            </Text>
          </Text>
        )}
      </View>
      <View className="gap-[7px]">
        <Card pad="none" className="overflow-hidden">
          <SettingsRow
            testID="bot-detail-delete"
            label={t`Delete this bot`}
            destructive
            accessibilityRole="button"
            onPress={() => confirmDelete(bot, () => router.dismissAll())}
          />
        </Card>
        <Text className="px-gutter text-label text-text-3">
          {t`Deletes its conversation and routines. Your other bots aren’t affected.`}
        </Text>
      </View>
    </ScrollView>
  );
}
