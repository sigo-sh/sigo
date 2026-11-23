// 官方条目详情（SIGLA-2495 ← web SIGLA-2494，ADR-0307 §10 / §11；`/bot-skill?skill=official-<key>`）：只有启停 / 可见范围 / 调用方式 +「跟随最新版本」+
// 「Copy to my skills」（复制后进编辑器）+「Remove from library」；无 Edit、无 History、无 Export。Content 只读显示平台最新版正文。已下线：Retired 提示，只留复制与移除。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import {
  useBotOfficialSkillContent,
  useBotOfficialSkills,
  useCopyOfficialSkill,
  useRemoveOfficialSkill,
  useSetOfficialSkillState,
  type OfficialSkillEntry,
} from "@sigla/skills";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Callout,
  LoadingPanel,
  Segmented,
  SettingsGroup,
  SettingsRow,
  StatePanel,
  Tag,
  Toggle,
} from "../../../ui";
import { officialSkillCopyOf } from "../officialSkillCopy";
import { officialTitle } from "./skillListCopy";
import { InvocationRows, ScopeEditor, StateScroll } from "./SkillStateSections";

export function OfficialSkillDetail({
  session,
  officialKey,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly officialKey: string;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const official = useBotOfficialSkills(session, demand);
  const bots = useBots(session, demand);
  if (official.data === undefined || bots.data === undefined) {
    return (
      <StateScroll>
        {official.isError || bots.isError ? (
          <StatePanel
            testID="bot-official-skill-error"
            message={t`Couldn’t load this skill. Check your connection and try again.`}
            onRetry={() => {
              void official.refetch();
              void bots.refetch();
            }}
          />
        ) : (
          <LoadingPanel testID="bot-official-skill-loading" />
        )}
      </StateScroll>
    );
  }
  const entry = official.data.find((item) => item.key === officialKey);
  if (entry === undefined) {
    return (
      <StateScroll>
        <StatePanel
          testID="bot-official-skill-missing"
          message={t`This official skill isn’t in your library. Add it from the official skills list.`}
        />
      </StateScroll>
    );
  }
  return <Overview session={session} entry={entry} bots={bots.data} />;
}

type Tab = "overview" | "content";

function Overview({
  session,
  entry,
  bots,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly entry: OfficialSkillEntry;
  readonly bots: ReturnType<typeof useBots>["data"] & object;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const copy = officialSkillCopyOf(entry.key);
  const title = officialTitle(i18n, entry.key);
  const copySkill = useCopyOfficialSkill(session);
  const remove = useRemoveOfficialSkill(session);
  const setState = useSetOfficialSkillState(session);
  const version = String(entry.latestVersion);
  const change = (patch: Parameters<typeof setState.mutate>[0]["patch"], onSaved?: () => void) =>
    setState.mutate(
      { key: entry.key, patch },
      {
        ...(onSaved === undefined ? {} : { onSuccess: onSaved }),
        onError: () => notify(t`Couldn’t save. Check your connection and try again.`, "error"),
      },
    );
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-[20px] px-gutter pb-10 pt-[12px]"
    >
      <View className="gap-1.5" testID="bot-official-skill-detail">
        <View className="flex-row flex-wrap items-center gap-1.5">
          <Text className="text-title font-semibold text-foreground">{title}</Text>
          <Tag tone="accent">{t`Official`}</Tag>
          {entry.retired ? (
            <Tag tone="warning">{t`Retired`}</Tag>
          ) : (
            !entry.enabled && <Tag>{t`Disabled`}</Tag>
          )}
        </View>
        <Text className="text-label text-text-3">
          {i18n._(msg({ message: `${entry.key} · Follows the latest version (v${version})` }))}
        </Text>
        {copy !== null && <Text className="text-body text-foreground">{i18n._(copy.summary)}</Text>}
        <Button
          variant="secondary"
          leftIcon="copy-outline"
          loading={copySkill.isPending}
          testID="bot-official-skill-copy"
          onPress={() =>
            copySkill.mutate(
              { key: entry.key, title },
              {
                // 复制后进编辑器（§10）：所有者在自己的副本上改
                onSuccess: (skill) =>
                  router.replace({
                    pathname: "/bot-skill-edit",
                    params: { skill: skill.skillId },
                  }),
                onError: () =>
                  notify(t`Couldn’t copy. Check your connection and try again.`, "error"),
              },
            )
          }
        >
          {t`Copy to my skills`}
        </Button>
      </View>
      {entry.retired && (
        <Callout tone="warning" testID="bot-official-skill-retired">
          {t`Sigla retired this skill. Bots no longer use it and routines that reference it don’t run. You can still copy it to your skills.`}
        </Callout>
      )}
      <Segmented
        value={tab}
        onChange={setTab}
        testID="bot-skill-tabs"
        options={[
          { value: "overview", label: t`Overview` },
          { value: "content", label: t`Content` },
        ]}
      />
      {tab === "content" ? (
        <OfficialContent session={session} officialKey={entry.key} />
      ) : (
        <>
          {!entry.retired && (
            <>
              <SettingsGroup
                caption={t`Status`}
                footer={t`Official skills follow the latest version from Sigla. Copy it to your skills to change it.`}
              >
                <SettingsRow
                  testID="bot-official-skill-enabled"
                  label={t`Enabled`}
                  last
                  control={
                    <Toggle
                      on={entry.enabled}
                      testID="bot-official-skill-enabled-toggle"
                      accessibilityLabel={t`Enabled`}
                      disabled={setState.isPending}
                      onChange={(enabled) => change({ enabled })}
                    />
                  }
                />
              </SettingsGroup>
              <ScopeEditor
                scoped={entry}
                bots={bots}
                saving={setState.isPending}
                onSave={(scope, onSaved) => change({ scope }, onSaved)}
              />
              <InvocationRows
                value={entry.invocation}
                disabled={setState.isPending}
                onChange={(invocation) => change({ invocation })}
              />
            </>
          )}
          <SettingsGroup
            caption={t`Remove from library`}
            footer={t`Bots stop using it. Your copies stay. You can add it back from the official skills list.`}
          >
            <SettingsRow
              testID="bot-official-skill-remove"
              label={t`Remove from library`}
              destructive
              last
              accessibilityRole="button"
              onPress={() =>
                remove.mutate(entry.key, {
                  onSuccess: () => router.back(),
                  onError: () =>
                    notify(t`Couldn’t remove. Check your connection and try again.`, "error"),
                })
              }
            />
          </SettingsGroup>
        </>
      )}
    </ScrollView>
  );
}

function OfficialContent({
  session,
  officialKey,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly officialKey: string;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const content = useBotOfficialSkillContent(session, officialKey, demand);
  if (content.data === undefined) {
    return content.isError ? (
      <StatePanel
        testID="bot-official-skill-content-error"
        message={t`Couldn’t load this skill. Check your connection and try again.`}
        onRetry={() => void content.refetch()}
      />
    ) : (
      <LoadingPanel testID="bot-official-skill-content-loading" />
    );
  }
  return (
    <View className="gap-3" testID="bot-official-skill-content">
      <Text className="text-label text-text-3">{content.data.description}</Text>
      <Text className="font-mono text-label text-foreground">{content.data.body}</Text>
    </View>
  );
}
