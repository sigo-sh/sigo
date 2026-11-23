// Skill 编辑器的错误文案（SIGLA-2480；参考资料的问题码 SIGLA-2481）：字段问题码与写入失败码 → 界面文字。界面文字是草稿，设计稿交付时由大佬过目（ADR-0307 §11）。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { BotSkillFailure, SkillDraftIssueCode } from "@sigla/skills";
import type { BotSkillError } from "@sigla/skills/shell";

export const SKILL_ISSUE_COPY: Readonly<Record<SkillDraftIssueCode, MessageDescriptor>> = {
  required: msg`Required.`,
  too_long: msg`Too long.`,
  invalid_name: msg`Use lowercase letters, numbers and single hyphens, like morning-brief.`,
  contains_nul: msg`Contains a character that can’t be saved.`,
  invalid_utf8: msg`Contains a character that can’t be saved.`,
  invalid_path: msg`Use letters, numbers, dots, hyphens and underscores in the file name, with no folders.`,
  unsupported_extension: msg`Only .md, .txt, .csv and .json files can be references.`,
  duplicate_path: msg`Another reference file already has this name.`,
  too_many: msg`A skill can have at most 8 reference files.`,
  invalid_connector: msg`This isn’t a connection a skill can require.`,
  duplicate_connector: msg`This connection is listed twice.`,
  unknown_connector: msg`This connection isn’t available. Remove it and pick one from the list.`,
  skill_too_large: msg`This skill is too large. Instructions and references together can be at most 200,000 characters.`,
  invalid_metadata_key: msg`This metadata key can’t be kept.`,
};

export const SKILL_FAILURE_COPY: Readonly<Record<BotSkillFailure, MessageDescriptor>> = {
  invalid_draft: msg`Fix the highlighted fields and try again.`,
  name_taken: msg`Another skill already uses this name.`,
  skill_changed: msg`This skill was changed somewhere else. Reload it and make your edit again.`,
  skill_not_found: msg`This skill no longer exists.`,
  skill_quota_exceeded: msg`Your skill library is full. Disable or shorten other skills first.`,
  invalid_scope: msg`One of the selected bots no longer exists. Reload and pick again.`,
  skill_version_unavailable: msg`That version’s content has been cleared, so it can’t be restored.`,
  invalid_import: msg`This doesn’t look like a SKILL.md file. Check the text and try again.`,
  skill_scan_rejected: msg`This skill contains content that can’t be saved. Fix the places listed below.`,
  invalid_catalog_description: msg`Write a catalog description of up to 1,024 characters.`,
  catalog_description_required: msg`Write a catalog description in your own words before turning this skill on.`,
  approval_not_found: msg`This change can’t be undone anymore.`,
  already_undone: msg`This change was already undone.`,
  revocation_changed: msg`Your skills changed since you opened this. Review the updated list and confirm again.`,
  revocation_failed: msg`Couldn’t roll back every skill, so nothing was changed. Try again.`,
  name_in_use: msg`One of your skills already uses this name. Rename yours to add the official skill.`,
  official_skill_retired: msg`Sigla retired this official skill, so it can’t be added or turned on.`,
  official_skill_not_found: msg`This official skill isn’t available.`,
  validation_error: msg`Couldn’t save this skill. Try again.`,
  session_invalid: msg`Your session expired. Log in again.`,
  unknown: msg`Couldn’t reach Bot. Check your connection and try again.`,
};

/**
 * 写入失败的文字（SIGLA-2484）：配额超额按哪项给具体数字（哪项 / 上限 / 现用 / 本次需要，ADR-0307 §3.2），其余按失败码。`null` = 不是
 * BotSkillError（网络等）。
 */
export function skillFailureText(i18n: I18n, error: BotSkillError | null): string {
  if (error === null) return i18n._(SKILL_FAILURE_COPY.unknown);
  const quota = error.quota;
  if (error.failure !== "skill_quota_exceeded" || quota === null) {
    return i18n._(SKILL_FAILURE_COPY[error.failure]);
  }
  const limit = i18n.number(quota.limit);
  const used = i18n.number(quota.used);
  const needed = i18n.number(quota.needed);
  switch (quota.kind) {
    case "count":
      return i18n._(
        msg({
          message: `Your library already has ${used} of ${limit} skills. Remove a skill before adding another.`,
        }),
      );
    case "content_chars":
      return i18n._(
        msg({
          message: `This needs ${needed} more characters, but your skills already use ${used} of ${limit}. Shorten other skills first.`,
        }),
      );
    case "storage_bytes":
      return i18n._(msg`Your skill library’s storage is full. Shorten your skills and try again.`);
  }
}
