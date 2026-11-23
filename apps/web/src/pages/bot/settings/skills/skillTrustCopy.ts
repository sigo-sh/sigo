// Skill 信任与导入的界面文字（SIGLA-2486 / 2487，ADR-0307 §2 / §5）：扫描规则、导入硬拒原因、已忽略字段、来源种类。界面文字是草稿，设计稿交付时由
// 大佬过目（ADR-0307 §11）。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { SkillOrigin } from "@sigla/agent-tooling";
import type {
  SkillImportIgnoredReason,
  SkillScanFinding,
  SkillScanRule,
  SkillUploadIssue,
} from "@sigla/skills";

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
