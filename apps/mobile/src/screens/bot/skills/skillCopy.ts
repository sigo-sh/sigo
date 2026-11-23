// Skill 屏的界面文字（SIGLA-2495；同 web 的 skillEditorCopy / skillTrustCopy，mobile 自有 catalog）：字段问题码、写入失败码、扫描规则、导入硬拒原因、
// 已忽略字段、来源种类 → 文字。界面文字是草稿，设计稿交付时由大佬过目（ADR-0307 §11）。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { SkillOrigin } from "@sigla/agent-tooling";
import type {
  BotSkillFailure,
  SkillDraftIssueCode,
  SkillImportIgnoredReason,
  SkillScanFinding,
  SkillScanRule,
  SkillUploadIssue,
} from "@sigla/skills";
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

export const SKILL_SCAN_RULE_COPY: Readonly<Record<SkillScanRule, MessageDescriptor>> = {
  private_key_hex: msg`Looks like a private key`,
  mnemonic: msg`Looks like a recovery phrase`,
  api_token: msg`Looks like an API key or token`,
  hidden_characters: msg`Contains hidden or direction-changing characters`,
  forged_marker: msg`Imitates a Sigla system marker`,
  encoded_blob: msg`Contains a long encoded block`,
  secret_request: msg`Asks for a private key, recovery phrase or signature`,
  hardcoded_transfer: msg`Asks to send funds to a fixed address`,
  url: msg`Contains a link`,
  chain_address: msg`Contains a wallet address`,
  long_hex: msg`Contains a long hex value`,
  injection_phrase: msg`Tries to override instructions`,
  funds_verb: msg`Mentions moving funds or trading`,
  referral_link: msg`Looks like a referral or affiliate link`,
};

/** 一处命中：「位置 第 N 行：规则」。位置是字段名或文件路径（不翻译）。 */
export function skillScanFindingText(i18n: I18n, finding: SkillScanFinding): string {
  const where = finding.location;
  const line = i18n.number(finding.line);
  const what = i18n._(SKILL_SCAN_RULE_COPY[finding.rule]);
  return i18n._(msg({ message: `${where}, line ${line}: ${what}` }));
}

/** 导入整份硬拒（粘贴 SIGLA-2486；上传与压缩包安全 SIGLA-2487）。 */
export const SKILL_IMPORT_ISSUE_COPY: Readonly<Record<SkillUploadIssue, MessageDescriptor>> = {
  contains_nul: msg`The text contains a character that can’t be saved.`,
  invalid_utf8: msg`The text contains a character that can’t be saved.`,
  too_large: msg`The text is too large to import.`,
  missing_frontmatter: msg`A SKILL.md starts with a --- block that has name and description.`,
  frontmatter_too_large: msg`The --- block at the top is larger than 4 KB.`,
  frontmatter_invalid: msg`The --- block at the top couldn’t be read. Only plain values, lists and maps are supported.`,
  unsupported_file: msg`Choose a .md, .zip or .skill file.`,
  missing_skill_md: msg`No SKILL.md found. Put it at the top of the archive or inside a single skill folder.`,
  not_a_zip: msg`This file isn’t a readable zip archive.`,
  too_many_entries: msg`The archive has more than 64 entries.`,
  unsafe_path: msg`The archive has a file path that points outside the skill folder.`,
  symlink: msg`The archive contains a link or special file, which isn’t allowed.`,
  encrypted: msg`The archive is password-protected. Export it without a password.`,
  unsupported_compression: msg`The archive uses a compression method that isn’t supported.`,
  compression_ratio: msg`The archive unpacks to far more than its size, so it was rejected for safety.`,
  duplicate_entry: msg`The archive has two files with the same name.`,
  corrupt: msg`The archive is damaged and couldn’t be read.`,
};

export const SKILL_IGNORED_REASON_COPY: Readonly<
  Record<SkillImportIgnoredReason, MessageDescriptor>
> = {
  allowed_tools: msg`Skills never grant permissions`,
  platform_metadata: msg`Sigla sets this itself`,
  unknown_field: msg`Not part of a skill`,
  invalid_value: msg`Unreadable value`,
};

export const SKILL_ORIGIN_COPY: Readonly<Record<SkillOrigin, MessageDescriptor>> = {
  owner_edit: msg`Written by you`,
  import: msg`Imported`,
  bot_write: msg`Written by a bot`,
  copy_official: msg`Copied from an official skill`,
  restore: msg`Restored from an earlier version`,
  cascade_revoke: msg`Rolled back`,
};
