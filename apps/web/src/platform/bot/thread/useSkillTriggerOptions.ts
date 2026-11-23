// `/` 技能候选（SIG-249 统一 TriggerPicker 的数据源）：本 bot 可见、启用的 skill（含仅点名的与官方条目）。
// 需要的连接不满足的置灰并写明缺什么；选择 / 上限由壳按输入框的 skill entity 算。
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useConnections } from "@sigla/connectors";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotOfficialSkills, useBotSkills } from "@sigla/skills";
import {
  botConnectorGrantsOfViews,
  mentionableSkillsOf,
  type MentionableSkill,
} from "@sigla/skills/shell";
import type { TriggerPickerOption } from "@sigla/widgets/chat";

import { officialSkillCopyOf } from "@/platform/bot/officialSkillCopy";

export interface SkillTriggerState {
  readonly candidates: readonly MentionableSkill[];
  readonly options: readonly TriggerPickerOption[];
  readonly loading: boolean;
  /** 至少一个候选的连接不满足（面板底部给「Open connections」）。 */
  readonly hasUnmet: boolean;
}

export function useSkillTriggerOptions({
  session,
  botId,
  query,
  pickedSkillIds,
}: {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly query: string;
  readonly pickedSkillIds: readonly string[];
}): SkillTriggerState {
  const { t, i18n } = useLingui();
  const skills = useBotSkills(session, ACTIVE_MARKET_DATA_DEMAND);
  const official = useBotOfficialSkills(session, ACTIVE_MARKET_DATA_DEMAND).data ?? [];
  const connections = useConnections(session, ACTIVE_MARKET_DATA_DEMAND);
  const loading = skills.data === undefined || connections.data === undefined;
  const candidates = loading
    ? []
    : mentionableSkillsOf(
        skills.data ?? [],
        botId,
        botConnectorGrantsOfViews(connections.data ?? [], botId),
        query,
        official,
      );
  const full = pickedSkillIds.length >= 3;
  return {
    candidates,
    hasUnmet: candidates.some((skill) => skill.unmet.length > 0),
    loading,
    options: candidates.slice(0, 6).map((skill) => {
      const officialCopy =
        skill.officialKey === null ? null : officialSkillCopyOf(skill.officialKey);
      const hint = officialCopy === null ? skill.description : i18n._(officialCopy.summary);
      return {
        id: skill.name,
        label: `/${skill.name}`,
        hint,
        selected: pickedSkillIds.includes(skill.skillId),
        disabled: skill.unmet.length > 0 || pickedSkillIds.includes(skill.skillId) || full,
        ...(skill.unmet.length === 0
          ? {}
          : {
              note: `${t`Needs a connection your bot doesn’t have:`} ${skill.unmet
                .map((item) => `${item.connector} (${item.level})`)
                .join(", ")}`,
            }),
      };
    }),
  };
}
