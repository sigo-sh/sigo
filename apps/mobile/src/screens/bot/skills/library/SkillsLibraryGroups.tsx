// 库页的列表分组（SIGLA-2495）：「Your skills」（行徽标文字 + 启用开关 / Select 时勾选）与「Official skills」（官方引用条目，下线的只能点进详情）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import type { OfficialSkillEntry, SkillSummary } from "@sigla/skills";
import { skillDisplayLabel } from "@sigla/skills/shell";

import { Checkbox, SettingsGroup, SettingsRow, Toggle } from "../../../../ui";
import { officialTitle, scopeSummary } from "../skillListCopy";
import type { SkillsBatch } from "./useSkillsBatch";

export function OwnedSkillsGroup({
  skills,
  bots,
  batch,
  saving,
  onOpen,
  onToggle,
}: {
  readonly skills: readonly SkillSummary[];
  readonly bots: readonly BotView[];
  readonly batch: SkillsBatch;
  readonly saving: boolean;
  readonly onOpen: (skillId: string) => void;
  readonly onToggle: (skill: SkillSummary, enabled: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const rowSub = (skill: SkillSummary) => {
    const used =
      skill.lastLoadedAt === null
        ? t`Not used yet`
        : i18n._(
            msg({
              message: `Last used ${ph({ date: i18n.date(skill.lastLoadedAt, { dateStyle: "medium" }) })}`,
            }),
          );
    return [
      ...(skill.enabled ? [] : [t({ message: "Off", context: "toggle-value" })]),
      ...(skill.trust === "untrusted" ? [t`Unverified`] : []),
      ...(skill.locked ? [t`Locked`] : []),
      ...(skill.invocation === "owner_only" ? [t`Only when you ask`] : []),
      `${skill.name} · v${String(skill.currentVersion)}`,
      scopeSummary(i18n, skill.scope, bots),
      used,
    ].join(" · ");
  };
  const { selecting, picked } = batch;
  return (
    <SettingsGroup caption={t`Your skills`}>
      {skills.map((skill, index) => (
        <SettingsRow
          key={skill.skillId}
          testID={`bot-skill-row-${skill.name}`}
          label={skillDisplayLabel(skill)}
          sub={rowSub(skill)}
          last={index === skills.length - 1}
          accessibilityRole={selecting ? "checkbox" : "button"}
          accessibilityState={selecting ? { checked: picked.has(skill.skillId) } : {}}
          chevron={!selecting}
          onPress={() => (selecting ? batch.togglePicked(skill.skillId) : onOpen(skill.skillId))}
          control={
            selecting ? (
              <Checkbox checked={picked.has(skill.skillId)} />
            ) : (
              <Toggle
                on={skill.enabled}
                testID={`bot-skill-enabled-${skill.name}`}
                accessibilityLabel={skillDisplayLabel(skill)}
                disabled={saving}
                onChange={(next) => onToggle(skill, next)}
              />
            )
          }
        />
      ))}
    </SettingsGroup>
  );
}

export function OfficialSkillsGroup({
  entries,
  saving,
  onOpen,
  onToggle,
}: {
  readonly entries: readonly OfficialSkillEntry[];
  readonly saving: boolean;
  readonly onOpen: (skillId: string) => void;
  readonly onToggle: (key: string, enabled: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <SettingsGroup caption={t`Official skills`}>
      {entries.map((entry, index) => {
        const title = officialTitle(i18n, entry.key);
        return (
          <SettingsRow
            key={entry.key}
            testID={`bot-official-skill-row-${entry.key}`}
            label={title}
            sub={[
              t`Official`,
              ...(entry.retired ? [t`Retired`] : []),
              ...(entry.invocation === "owner_only" ? [t`Only when you ask`] : []),
              `v${String(entry.latestVersion)}`,
            ].join(" · ")}
            last={index === entries.length - 1}
            accessibilityRole="button"
            chevron={entry.retired}
            onPress={() => onOpen(entry.skillId)}
            {...(entry.retired
              ? {}
              : {
                  control: (
                    <Toggle
                      on={entry.enabled}
                      testID={`bot-official-skill-enabled-${entry.key}`}
                      accessibilityLabel={title}
                      disabled={saving}
                      onChange={(enabled) => onToggle(entry.key, enabled)}
                    />
                  ),
                })}
          />
        );
      })}
    </SettingsGroup>
  );
}
