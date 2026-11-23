// 「技能」库页（SIGLA-2495，ADR-0307 §11 mobile 侧）——push 屏 `/bot-skills`，Bot 设置「Skills」行进入（紧跟 Connections）。所有者级整页：
// 新建 / 导入 / 官方目录入口、筛选（全部 / 已开 / 已关 / 未验证 / 30 天未用，口径归 `skillMatchesLibraryFilter`，与 web 同一份）、批量启停（Select）、
// skill 行（徽标文字 + 启用开关）、官方条目一组、最近活动、容量行、「允许 bot 写 skill」开关。`?bot=<id>` 只看对这个 bot 可见的（bot 资料页进来）。
// 不可信且没写目录描述的 skill 不能直接开（§5.3）：开关改为进详情去写目录描述；批量启用时跳过它们并提示。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import {
  useBotOfficialSkills,
  useBotSkills,
  useSetBotSkillState,
  useSetOfficialSkillState,
  type SkillLibraryFilter,
  type SkillSummary,
} from "@sigla/skills";
import {
  SKILL_LIBRARY_FILTERS,
  skillMatchesLibraryFilter,
  skillNeedsCatalogDescription,
  skillVisibleToBot,
} from "@sigla/skills/shell";

import { notify } from "../../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import {
  BottomActionBar,
  Button,
  Chip,
  Header,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  StatePanel,
} from "../../../../ui";
import { useBotOwnerSession } from "../../useBotOwnerSession";
import { SkillsLibraryFooter } from "./SkillsLibraryFooter";
import { OfficialSkillsGroup, OwnedSkillsGroup } from "./SkillsLibraryGroups";
import { useSkillsBatch } from "./useSkillsBatch";

export function SkillsScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const { bot: botFilter } = useLocalSearchParams<{ bot?: string }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const skills = useBotSkills(session, demand);
  const official = useBotOfficialSkills(session, demand).data ?? [];
  const bots = useBots(session, demand).data ?? [];
  const setState = useSetBotSkillState(session);
  const setOfficialState = useSetOfficialSkillState(session);
  const [filter, setFilter] = useState<SkillLibraryFilter>("all");
  const batch = useSkillsBatch(skills.data, setState);

  const filterBotName =
    botFilter === undefined ? null : (bots.find((bot) => bot.botId === botFilter)?.name ?? null);
  const nowMs = skills.dataUpdatedAt;
  const listed = (
    item: Parameters<typeof skillVisibleToBot>[0] & Parameters<typeof skillMatchesLibraryFilter>[0],
  ) =>
    (botFilter === undefined || skillVisibleToBot(item, botFilter)) &&
    skillMatchesLibraryFilter(item, filter, nowMs);
  const all = skills.data;
  const visible = all?.filter(listed);
  const officialListed = official.filter(listed);

  const saveFailed = () => notify(t`Couldn’t save. Check your connection and try again.`, "error");
  const open = (skillId: string) =>
    router.push({ pathname: "/bot-skill", params: { skill: skillId } });
  const toggle = (skill: SkillSummary, enabled: boolean) => {
    if (enabled && skillNeedsCatalogDescription(skill)) {
      open(skill.skillId);
      return;
    }
    setState.mutate({ skillId: skill.skillId, patch: { enabled } }, { onError: saveFailed });
  };

  const filterLabels: Record<SkillLibraryFilter, string> = {
    all: t`All`,
    on: t`On`,
    off: t({ message: "Off", context: "toggle-value" }),
    unverified: t`Unverified`,
    stale: t`Not used in 30 days`,
  };

  return (
    <Screen surface="grouped" underHeader testID="bot-skills-screen">
      <Header
        title={t`Skills`}
        border={false}
        rightLabel={batch.selecting ? t`Done` : t`Select`}
        onRightLabelPress={batch.toggleSelecting}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        <Text className="text-label text-text-3">
          {t`Methods your bots read and follow when a task matches what a skill is for. Skills never give a bot new permissions.`}
        </Text>
        <SettingsGroup>
          <SettingsRow
            testID="bot-skills-new"
            label={t`New skill`}
            chevron
            accessibilityRole="button"
            onPress={() => router.push("/bot-skill-edit")}
          />
          <SettingsRow
            testID="bot-skills-import"
            label={t`Import a skill`}
            chevron
            accessibilityRole="button"
            onPress={() => router.push("/bot-skill-import")}
          />
          <SettingsRow
            testID="bot-skills-official"
            label={t`Browse official skills`}
            chevron
            accessibilityRole="button"
            last
            onPress={() => router.push("/bot-skill-official")}
          />
        </SettingsGroup>

        {botFilter !== undefined && (
          <View className="flex-row items-center gap-2" testID="bot-skills-filter-bot">
            <Text className="text-label text-text-3">
              {filterBotName === null
                ? t`Visible to one bot`
                : i18n._(msg({ message: `Visible to ${ph({ bot: filterBotName })}` }))}
            </Text>
            <Button
              variant="link"
              size="small"
              testID="bot-skills-filter-bot-clear"
              onPress={() => router.setParams({ bot: undefined })}
            >
              {t`Show all skills`}
            </Button>
          </View>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View className="flex-row gap-2">
            {SKILL_LIBRARY_FILTERS.map((value) => (
              <Chip
                key={value}
                on={filter === value}
                testID={`bot-skills-filter-${value}`}
                onPress={() => setFilter(value)}
              >
                {filterLabels[value]}
              </Chip>
            ))}
          </View>
        </ScrollView>

        {visible === undefined ? (
          skills.isError ? (
            <StatePanel
              testID="bot-skills-error"
              message={t`Couldn’t load your skills.`}
              onRetry={() => void skills.refetch()}
            />
          ) : (
            <LoadingPanel testID="bot-skills-loading" />
          )
        ) : visible.length === 0 ? (
          <StatePanel
            testID="bot-skills-empty"
            message={
              all?.length === 0
                ? t`No skills yet. Write down how you want a recurring task done, like your morning brief or a risk check.`
                : t`No skills match this filter.`
            }
          />
        ) : (
          <OwnedSkillsGroup
            skills={visible}
            bots={bots}
            batch={batch}
            saving={setState.isPending}
            onOpen={open}
            onToggle={toggle}
          />
        )}

        {officialListed.length > 0 && (
          <OfficialSkillsGroup
            entries={officialListed}
            saving={setOfficialState.isPending}
            onOpen={open}
            onToggle={(key, enabled) =>
              setOfficialState.mutate({ key, patch: { enabled } }, { onError: saveFailed })
            }
          />
        )}

        <SkillsLibraryFooter session={session} demand={demand} bots={bots} />
      </ScrollView>
      {batch.selecting && (
        // split 栏每格是竖向槽：按钮用 `full`（横向撑满），别写 `flex-1`——竖向 flex-basis 0 会把按钮压成 0 高、整条不在屏上也不在 a11y 树（SIGLA-2479 M3）
        <BottomActionBar testID="bot-skills-batch-bar">
          <Button
            variant="secondary"
            size="large"
            full
            disabled={batch.picked.size === 0 || batch.batching}
            testID="bot-skills-batch-off"
            onPress={() => void batch.run(false)}
          >
            {t`Turn off`}
          </Button>
          <Button
            variant="primary"
            size="large"
            full
            loading={batch.batching}
            disabled={batch.picked.size === 0}
            testID="bot-skills-batch-on"
            onPress={() => void batch.run(true)}
          >
            {t`Turn on`}
          </Button>
        </BottomActionBar>
      )}
    </Screen>
  );
}
