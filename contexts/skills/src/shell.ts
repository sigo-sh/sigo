// @sigla/skills 的 `/shell` 门（两壳 + 核心的非渲染代码，React-free、无存储 / node 依赖）：纯函数、schema、词表。
export {
  skillWriteBodyPreview,
  skillWriteCardView,
  skillWriteCardsOf,
  type SkillWriteCard,
  type SkillWriteCardCurrent,
  type SkillWriteCardDraft,
  type SkillWriteCardStatus,
  type SkillWriteCardTarget,
  type SkillWriteCardView,
} from "./application/client/skills/skillWriteCardModel";
export {
  skillWriteNotesOf,
  type SkillWriteNote,
} from "./application/client/skills/skillWriteNoteModel";
export {
  SKILL_LIBRARY_FILTERS,
  skillMatchesLibraryFilter,
  type SkillLibraryFilter,
} from "./domain/calculators/skills/skillLibraryFilter";
export {
  diffSkillVersions,
  type SkillDiffHunk,
  type SkillDiffLine,
  type SkillDiffSide,
  type SkillFieldDiff,
} from "./domain/skills/content/skillDiff";
export {
  SKILL_REFERENCES_DIR,
  SKILL_REFERENCE_EXTENSIONS,
  SKILL_REFERENCE_MAX_CHARS,
  SKILL_REFERENCE_MAX_FILES,
  SKILL_TOTAL_MAX_CHARS,
  skillReferenceFileName,
  type SkillReference,
} from "./domain/skills/content/skillReferences";
export {
  scanSkillDraft,
  type SkillScanFinding,
  type SkillScanResult,
  type SkillScanRule,
  type SkillScanTier,
} from "./domain/skills/content/skillScan";
export {
  OFFICIAL_SKILLS,
  officialKeyOfSkillId,
  officialPlatformVersion,
  officialSkillEntryId,
  officialPreinstalledKeys,
  officialSkill,
  type OfficialSkill,
  type OfficialCatalogStatus,
} from "./domain/skills/official/officialSkills";
export {
  skillContentChars,
  skillImportCapacity,
  type SkillCapacityLine,
  type SkillImportCapacity,
} from "./domain/skills/skillCapacity";
export { skillRestoreSkips, skillUndoTarget } from "./domain/skills/skillHistory";
export {
  skillRevocationDescendants,
  SkillRevocationRequestSchema,
  SkillRevocationRootSchema,
  type SkillRevocationPreview,
  type SkillRevocationRequest,
  type SkillRevocationRoot,
  type SkillDerivationView,
  type SkillRevocationResult,
  type SkillRevocationStep,
  type SkillRevocationStepView,
} from "./domain/skills/skillLineage";
export {
  SKILL_CHANGE_NOTE_MAX_CHARS,
  normalizeCatalogDescription,
  skillDisplayLabel,
  skillNeedsCatalogDescription,
  skillVisibleToBot,
  skillsAvailableToBot,
  SkillCreateRequestSchema,
  SkillImportRequestSchema,
  SKILL_CONTENT_CHARS_LIMIT,
  SKILL_COUNT_LIMIT,
  SkillRestoreRequestSchema,
  SkillStateRequestSchema,
  type SkillCreateRequest,
  type SkillImportRequest,
  type SkillUpdateRequest,
  SkillUpdateRequestSchema,
  type SkillDetail,
  type SkillHardDeleted,
  type SkillLibrarySnapshot,
  type SkillAutoDisabled,
  type SkillStateError,
  type SkillStateRequest,
  type SkillRestoreRequest,
  type SkillVersionSummary,
  SkillLibrarySettingsSchema,
  type SkillLibrarySettings,
  OfficialSkillCopyRequestSchema,
  OfficialSkillStateRequestSchema,
  type OfficialSkillContentView,
  type OfficialSkillCopyRequest,
  type OfficialSkillStateRequest,
  type OfficialSkillEntry,
  type OfficialSkillWriteError,
  type SkillInvocation,
  type SkillScope,
  type SkillSummary,
  type SkillWriteError,
  type SkillLibraryUsage,
  type SkillQuotaExceeded,
  type SkillVersionActor,
  type SkillVersionContent,
  type OfficialCatalogItem,
} from "./domain/skills/skillProtocol";
export {
  SKILL_REQUIRED_CONNECTIONS_MAX,
  type SkillRequiredConnection,
  type SkillRequiredLevel,
  skillConnectorOptions,
  type SkillConnectorOption,
  type SkillGrantLevel,
} from "./domain/skills/skillRequirements";
export {
  SKILL_BODY_MAX_CHARS,
  SKILL_DESCRIPTION_MAX_CHARS,
  SKILL_TITLE_MAX_CHARS,
  skillTextLength,
  validateSkillDraft,
  type SkillDraft,
  type SkillDraftField,
  type SkillDraftIssue,
  type SkillDraftIssueCode,
} from "./domain/skills/skillRules";
export {
  SKILL_ARCHIVE_MAX_BYTES,
  type SkillArchiveIssue,
} from "./domain/skills/transfer/skillArchive";
export {
  parseSkillMarkdown,
  suggestSkillName,
  type SkillImportIgnored,
  type SkillImportIgnoredReason,
  type SkillImportIssue,
  type SkillImportParsed,
} from "./domain/skills/transfer/skillImport";
export {
  SKILL_UPLOAD_EXTENSIONS,
  parseSkillUpload,
  type SkillUploadIssue,
  type SkillUploadParse,
  type SkillUploadParsed,
} from "./domain/skills/transfer/skillUpload";
export { SKILL_ROUTINE_PLATFORM_RULE } from "./domain/skills/skillProtocol";
export {
  SKILL_MENTION_REMOVED,
  skillRefsOfMetadata,
  parseSkillMentionIds,
  type SkillMentionContent,
} from "./domain/skills/usage/skillMention";
export {
  botConnectorGrantsOfViews,
  mentionableSkillsOf,
  type MentionableSkill,
  type SkillConnectionGrantView,
} from "./domain/skills/usage/skillMentionPicker";
export {
  skillVersionRefOfTaint,
  taintSourcesWithSkills,
  projectedReadSkillRefs,
  skillsInContextOf,
  type SkillVersionRef,
  skillsInContextAudit,
} from "./domain/skills/usage/skillsInContext";
export {
  BotSkillError,
  decodeAutoDisabledSkills,
} from "./infrastructure/client/skills/botSkillApi";
export { type SkillActivityView, type SkillAutoDisableReason } from "./domain/skills/skillAudit";
export { type SkillExportFile } from "./domain/skills/transfer/skillExport";
export { removeSkillReadCopies, SKILL_REMOVED } from "./domain/skills/skillRemoval";
export { historyWithSkillMentions } from "./domain/calculators/skills/skillMentions";
export {
  SKILL_PLATFORM_RULE,
  skillCatalogSection,
  type SkillCatalogEntry,
} from "./domain/skills/skillCatalog";
export {
  skillLoadTaint,
  skillTrustOf,
  UNTRUSTED_SKILL_PLATFORM_RULE,
  wrapUntrustedSkillText,
} from "./domain/skills/skillTrust";
export {
  SAVE_SKILL_TOOL,
  type SaveSkillOutput,
  type SkillBotWriteRejection,
  type SkillFieldChangeView,
  type SkillWriteChange,
  type SkillWriteOutcome,
} from "./domain/skills/usage/skillWriteProtocol";
export {
  NO_TRAINING_CONNECTOR_IDS,
  taintHasNoTrainingContent,
} from "./domain/skills/content/skillNoTraining";
export { type SkillPassthrough } from "./domain/skills/content/skillPassthrough";
export {
  skillImportTaintSource,
  skillTaintSource,
  SKILL_IMPORT_PASTE_LABEL,
} from "./domain/skills/skillTaintSource";
export { SKILLS_QUERY_ROOT } from "./infrastructure/client/skills/skillQueryKeys";
