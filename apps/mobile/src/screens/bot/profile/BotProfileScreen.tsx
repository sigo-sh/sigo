// Bot 画像页（SIGLA-1658 → SIGLA-2024，稿 `mobile-bot-profile` / `mobile-bot-profile-full`）——overlay `/bot-profile`，Bot 设置 /
// 聊天记忆行（`View in Profile` / `Review`）进入。所有者级、全部 bot 共享：平铺、新的在上；标签 `Auto` / `Confirmed` / `You` + 来源 · 时间；
// 额度只给「已用 %」+ 进度条（不露条数与 token），写满出提示并禁用添加（bot 仍可替换）。
// 条目多于 5 条时先只列最新 5 条 +「Show all N」（稿 `mobile-bot-profile-full`）。
// 点条目开条目 sheet（改写 / 跳回原话 / 移除，与 Web 的行内编辑不同是有意的）；跳回原话在 sheet 原生关闭完成后进那个 bot 的对话并定位
// （原话已搬进冷归档也会往前翻到它，`searchHistory`）。
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useBotProfile,
  type BotMessageFocus,
  type ProfileEntryView,
  type ProfileSnapshot,
} from "@sigla/bot";
import {
  profileEntriesNewestFirst,
  profileIsFull,
  profileUsedPercent,
  requestMessageFocus,
} from "@sigla/bot/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Callout,
  Card,
  EmptyState,
  Header,
  LoadingPanel,
  Screen,
  SettingsRow,
  Sheet,
  StatePanel,
  Tag,
} from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { useOwnerSessionSheet } from "../useOwnerSessionSheet";
import { useProfileEntryCopy } from "./profileEntryCopy";
import { ProfileEntrySheet, type ProfileEntrySheetResult } from "./ProfileEntrySheet";

export function BotProfileScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const profile = useBotProfile(session, demand);
  // 新增 / 编辑条目的 sheet 归本屏（ADR-0233）：主体（会话 + 条目）在呈现时冻结，会话一变即按取消收起
  const entrySheet = useOwnerSessionSheet<EntrySubject, ProfileEntrySheetResult>(session);
  const openEntry = async (entry?: ProfileEntryView) => {
    if (session == null) return;
    const outcome = await entrySheet.present({
      session,
      ...(entry === undefined ? {} : { entry }),
    });
    // 跳回原话：sheet 原生关闭完成后才进对话（定位交给线程，没载入就往前翻）
    if (outcome.status === "confirmed" && outcome.value.kind === "jump")
      openSourceMessage(outcome.value.focus);
  };
  const openSourceMessage = (focus: BotMessageFocus) => {
    requestMessageFocus({ ...focus, searchHistory: true });
    router.push({ pathname: "/bot-chat", params: { bot: focus.botId } });
  };

  return (
    <Screen surface="grouped" testID="bot-profile-screen">
      <Header title={t`Profile`} border={false} />
      {profile.isError ? (
        <StatePanel
          testID="bot-profile-error"
          fill
          tone="short"
          message={t`Couldn’t reach Bot. Check your connection and try again.`}
          onRetry={() => void profile.refetch()}
        />
      ) : profile.data === undefined || session == null ? (
        <LoadingPanel testID="bot-profile-loading" fill />
      ) : (
        <ProfileBody snapshot={profile.data} onOpenEntry={(entry) => void openEntry(entry)} />
      )}
      <Sheet controller={entrySheet.controller} testID="bot-profile-entry">
        {entrySheet.subject !== null && (
          <ProfileEntrySheet
            session={entrySheet.subject.session}
            {...(entrySheet.subject.entry === undefined ? {} : { entry: entrySheet.subject.entry })}
            onDone={(result) => entrySheet.controller.confirm(result)}
          />
        )}
      </Sheet>
    </Screen>
  );
}

/** 折叠时列出的条数（稿 `mobile-bot-profile` 列满 5 条，写满态 5 条 +「Show all 31」）。 */
const COLLAPSED_ENTRIES = 5;

interface EntrySubject {
  readonly session: UserSessionMetadata;
  /** 不传 = 新增。 */
  readonly entry?: ProfileEntryView;
}

function ProfileBody({
  snapshot,
  onOpenEntry,
}: {
  snapshot: ProfileSnapshot;
  /** 不传条目 = 新增。 */
  onOpenEntry: (entry?: ProfileEntryView) => void;
}) {
  const { t, i18n } = useLingui();
  const copyOf = useProfileEntryCopy();
  const [expanded, setExpanded] = useState(false);
  const full = profileIsFull(snapshot);
  const all = profileEntriesNewestFirst(snapshot.entries);
  const count = all.length;
  const collapsed = !expanded && count > COLLAPSED_ENTRIES;
  const entries = collapsed ? all.slice(0, COLLAPSED_ENTRIES) : all;
  const used = `${String(profileUsedPercent(snapshot))}%`;

  return (
    <ScrollView contentContainerClassName="gap-5 px-gutter pb-10 pt-[12px]">
      <Text className="px-gutter text-label text-muted-foreground">
        {t`All your bots read this when they reply. They save what you tell them directly and ask first about anything else. You can change or remove any of it.`}
      </Text>
      {full && (
        <Callout testID="bot-profile-full" tone="warning" size="md" title={t`Your profile is full`}>
          {t`Bots can’t remember anything new until you remove something. They can still update what’s here.`}
        </Callout>
      )}
      <View testID="bot-profile-used" className="gap-1.5 px-gutter">
        <View className="flex-row justify-between">
          <Text className="text-label text-muted-foreground">{t`Space used`}</Text>
          <Text
            testID="bot-profile-used-value"
            className={`text-label font-semibold ${full ? "text-warning" : "text-foreground"}`}
          >
            {used}
          </Text>
        </View>
        <View className="h-1.5 overflow-hidden rounded-full bg-fill-2">
          <View
            className={`h-full rounded-full ${full ? "bg-warning" : "bg-foreground"}`}
            style={{ width: used }}
          />
        </View>
      </View>
      {entries.length === 0 ? (
        <EmptyState
          testID="bot-profile-empty"
          icon="person-circle-outline"
          text={t`Nothing here yet. Tell a bot about your preferences, or add them yourself.`}
        />
      ) : (
        <Card pad="none" className="overflow-hidden">
          {entries.map((entry, index) => {
            const copy = copyOf(entry);
            return (
              <SettingsRow
                key={entry.entryId}
                testID={`bot-profile-entry-${entry.entryId}`}
                label={entry.body}
                sub={
                  <View className="mt-[3px] flex-row items-center gap-1.5">
                    <Tag tone={entry.source === "bot_auto" ? "accent" : "neutral"}>{copy.tag}</Tag>
                    <Text className="text-label text-text-3">{copy.meta}</Text>
                  </View>
                }
                chevron
                last={index === entries.length - 1}
                accessibilityRole="button"
                onPress={() => onOpenEntry(entry)}
              />
            );
          })}
        </Card>
      )}
      {collapsed && (
        <Pressable
          testID="bot-profile-show-all"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setExpanded(true)}
        >
          <Text className="text-center text-label text-muted-foreground">
            {i18n._(msg({ message: `Show all ${ph({ count })}` }))}
          </Text>
        </Pressable>
      )}
      <Button
        testID="bot-profile-add"
        variant="secondary"
        leftIcon="add"
        full
        disabled={full}
        onPress={() => onOpenEntry()}
      >
        {t`Add to profile`}
      </Button>
      <Text className="px-gutter text-label text-text-3">
        {t`This guides your bots but doesn’t block orders. For a hard stop, set a trading limit.`}
      </Text>
    </ScrollView>
  );
}
