// Skill 详情（SIGLA-2495，ADR-0307 §11）——push 屏 `/bot-skill?skill=`：Overview（库状态段 + 目录描述 + 可见范围 + 调用方式 + 需要的连接 +
// 来源与信任 + 导出 / 级联撤销 / 删除）/ Content（当前版本只读）/ History（版本、Compare、Restore、Undo）。内容在全屏编辑屏改（顶栏 Edit）。
// 官方引用条目（id = `official-<key>`）走 `OfficialSkillDetail`：只有库状态 + 复制为我的 + 移除，无 Edit / History / Export。
// 库状态不出版本、只影响下一 Run 的目录；每项变化写所有者级审计（库页最近活动）。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import {
  useBotSkill,
  useSetBotSkillState,
  type SkillDetail,
  type SkillRevocationRoot,
} from "@sigla/skills";
import {
  officialKeyOfSkillId,
  skillDisplayLabel,
  skillNeedsCatalogDescription,
  skillVisibleToBot,
} from "@sigla/skills/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Header,
  LoadingPanel,
  Screen,
  Segmented,
  SettingsGroup,
  SettingsRow,
  StatePanel,
  Tag,
  Toggle,
} from "../../../ui";
import { scheduleSkillParams } from "../scheduleSkill";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { OfficialSkillDetail } from "./OfficialSkillDetail";
import { SkillActions } from "./SkillDetailActions";
import { SkillHistoryPanel, VersionContent } from "./SkillHistoryPanel";
import { SkillRequiredConnectionsList } from "./SkillOverviewSections";
import { InvocationRows, ScopeEditor, StateScroll } from "./SkillStateSections";
import {
  SkillCatalogSection,
  SkillEnablePanel,
  SkillProvenanceSection,
  SkillRevocationPanel,
} from "./SkillTrustSections";

type Tab = "overview" | "content" | "history";

export function SkillDetailScreen() {
  const { t } = useLingui();
  const { skill: skillId = "", tab } = useLocalSearchParams<{ skill?: string; tab?: string }>();
  const session = useBotOwnerSession();
  const officialKey = officialKeyOfSkillId(skillId);
  return (
    <Screen surface="grouped" underHeader testID="bot-skill-screen">
      {officialKey === null ? (
        <OwnedSkillDetail
          session={session}
          skillId={skillId}
          initialTab={tab === "history" ? "history" : "overview"}
        />
      ) : (
        <>
          <Header title={t`Skill`} border={false} />
          <OfficialSkillDetail session={session} officialKey={officialKey} />
        </>
      )}
    </Screen>
  );
}

function OwnedSkillDetail({
  session,
  skillId,
  initialTab,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skillId: string;
  readonly initialTab: Tab;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const skill = useBotSkill(session, skillId, demand);
  const bots = useBots(session, demand);
  if (skill.data === undefined || bots.data === undefined) {
    return (
      <>
        <Header title={t`Skill`} border={false} />
        <StateScroll>
          {skill.isError || bots.isError ? (
            <StatePanel
              testID="bot-skill-error"
              message={t`Couldn’t load this skill. Check your connection and try again.`}
              onRetry={() => {
                void skill.refetch();
                void bots.refetch();
              }}
            />
          ) : (
            <LoadingPanel testID="bot-skill-loading" />
          )}
        </StateScroll>
      </>
    );
  }
  return (
    <>
      <Header
        title={skillDisplayLabel(skill.data)}
        border={false}
        rightLabel={t`Edit`}
        onRightLabelPress={() =>
          router.push({ pathname: "/bot-skill-edit", params: { skill: skill.data.skillId } })
        }
      />
      <SkillBody session={session} skill={skill.data} bots={bots.data} initialTab={initialTab} />
    </>
  );
}

function SkillBody({
  session,
  skill,
  bots,
  initialTab,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skill: SkillDetail;
  readonly bots: ReturnType<typeof useBots>["data"] & object;
  readonly initialTab: Tab;
}) {
  const { t } = useLingui();
  const [tab, setTab] = useState<Tab>(initialTab);
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-[20px] px-gutter pb-10 pt-[12px]"
    >
      <View className="gap-1.5" testID="bot-skill-detail">
        <View className="flex-row flex-wrap items-center gap-1.5">
          {!skill.enabled && <Tag>{t`Disabled`}</Tag>}
          {skill.locked && <Tag>{t`Locked`}</Tag>}
          {skill.trust === "untrusted" && <Tag tone="warning">{t`Unverified`}</Tag>}
        </View>
        <Text className="text-label text-text-3">{`${skill.name} · v${String(skill.currentVersion)}`}</Text>
        <Text className="text-body text-foreground">{skill.description}</Text>
      </View>
      <Segmented
        value={tab}
        onChange={setTab}
        testID="bot-skill-tabs"
        options={[
          { value: "overview", label: t`Overview` },
          { value: "content", label: t`Content` },
          { value: "history", label: t`History` },
        ]}
      />
      {tab === "overview" && <OverviewTab session={session} skill={skill} bots={bots} />}
      {tab === "content" && (
        <View testID="bot-skill-content">
          <VersionContent content={skill} />
        </View>
      )}
      {tab === "history" && <SkillHistoryPanel session={session} skill={skill} />}
    </ScrollView>
  );
}

function OverviewTab({
  session,
  skill,
  bots,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skill: SkillDetail;
  readonly bots: ReturnType<typeof useBots>["data"] & object;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const setState = useSetBotSkillState(session);
  const [enabling, setEnabling] = useState(false);
  const [tracing, setTracing] = useState<SkillRevocationRoot | null>(null);
  const createRoutineBot = skill.enabled
    ? bots.find((item) => skillVisibleToBot(skill, item.botId))
    : undefined;
  const change = (patch: Parameters<typeof setState.mutate>[0]["patch"]) =>
    setState.mutate(
      { skillId: skill.skillId, patch },
      { onError: () => notify(t`Couldn’t save. Check your connection and try again.`, "error") },
    );
  return (
    <>
      <SettingsGroup
        caption={t`Status`}
        footer={t`Disabled skills stay in your library but no bot sees them. Bots can’t change a locked skill; you can still edit it yourself.`}
      >
        <SettingsRow
          testID="bot-skill-detail-enabled"
          label={t`Enabled`}
          control={
            <Toggle
              on={skill.enabled}
              testID="bot-skill-detail-enabled-toggle"
              accessibilityLabel={t`Enabled`}
              disabled={setState.isPending}
              onChange={(enabled) =>
                // 不可信且没有目录描述（§5.3）：先写目录描述再一并启用
                enabled && skillNeedsCatalogDescription(skill)
                  ? setEnabling(true)
                  : change({ enabled })
              }
            />
          }
        />
        <SettingsRow
          testID="bot-skill-detail-locked"
          label={t`Locked`}
          last
          control={
            <Toggle
              on={skill.locked}
              testID="bot-skill-detail-locked-toggle"
              accessibilityLabel={t`Locked`}
              disabled={setState.isPending}
              onChange={(locked) => change({ locked })}
            />
          }
        />
      </SettingsGroup>
      {/* 「Create a Routine with it」（ADR-0307 §9.5，SIGLA-2496；ADR-0370 §6）：打开能看见它的第一个 bot 的线程，
          只预填 task 文案并点名这份 skill；没有能看见它的 bot（停用 / 指定集合为空）不给 */}
      {createRoutineBot !== undefined && (
        <SettingsGroup>
          <SettingsRow
            testID="bot-skill-detail-create-routine"
            label={t`Create a Routine with it`}
            chevron
            last
            onPress={() =>
              router.push({
                pathname: "/bot-chat",
                params: {
                  bot: createRoutineBot.botId,
                  ...scheduleSkillParams(i18n, {
                    // 用 name 点名：`read_skill` 入参与目录列的都是 name；name 为空才退回标题
                    label: skill.name !== "" ? skill.name : (skill.title ?? ""),
                  }),
                },
              })
            }
          />
        </SettingsGroup>
      )}
      {enabling && (
        <SkillEnablePanel session={session} skill={skill} onDone={() => setEnabling(false)} />
      )}

      {!enabling && <SkillCatalogSection session={session} skill={skill} />}

      <ScopeEditor
        scoped={skill}
        bots={bots}
        saving={setState.isPending}
        onSave={(scope, onSaved) =>
          setState.mutate({ skillId: skill.skillId, patch: { scope } }, { onSuccess: onSaved })
        }
      />
      <InvocationRows
        value={skill.invocation}
        disabled={setState.isPending}
        onChange={(invocation) => change({ invocation })}
      />

      <SkillRequiredConnectionsList session={session} skill={skill} />

      <SkillProvenanceSection skill={skill} onTrace={setTracing} />
      {tracing !== null && (
        <SkillRevocationPanel session={session} root={tracing} onClose={() => setTracing(null)} />
      )}

      <SkillActions
        session={session}
        skill={skill}
        onRevoke={() => setTracing({ kind: "skill", skillId: skill.skillId })}
      />
    </>
  );
}
