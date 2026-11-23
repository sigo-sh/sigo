// @sigla/skills 的 `.` 门（两壳）：类型 + 管理 hook + runtime slot。ADR-0323 §5：只导出类型、`use*`、`*RuntimeSlot`。
export { type SkillWriteNote } from "./application/client/skills/skillWriteNoteModel";
export {
  type SkillWriteCard,
  type SkillWriteCardCurrent,
  type SkillWriteCardDraft,
  type SkillWriteCardStatus,
  type SkillWriteCardTarget,
  type SkillWriteCardView,
} from "./application/client/skills/skillWriteCardModel";
export {
  type SkillDraft,
  type SkillDraftField,
  type SkillDraftIssue,
  type SkillDraftIssueCode,
} from "./domain/skills/skillRules";
export { type SkillReference } from "./domain/skills/content/skillReferences";
export {
  type SkillAutoDisabled,
  type SkillDetail,
  type SkillInvocation,
  type SkillScope,
  type SkillSummary,
  type SkillWriteError,
  type SkillLibraryUsage,
  type SkillQuotaExceeded,
  type SkillVersionActor,
  type SkillVersionContent,
  type SkillVersionSummary,
  type OfficialCatalogItem,
  type OfficialSkillContentView,
  type OfficialSkillEntry,
} from "./domain/skills/skillProtocol";
export {
  type SkillDiffHunk,
  type SkillDiffLine,
  type SkillDiffSide,
  type SkillFieldDiff,
} from "./domain/skills/content/skillDiff";
export {
  type OfficialCatalogStatus,
  type OfficialSkill,
} from "./domain/skills/official/officialSkills";
export {
  type SkillDerivationView,
  type SkillRevocationPreview,
  type SkillRevocationResult,
  type SkillRevocationRoot,
  type SkillRevocationStep,
  type SkillRevocationStepView,
} from "./domain/skills/skillLineage";
export {
  type SaveSkillOutput,
  type SkillBotWriteRejection,
  type SkillFieldChangeView,
  type SkillWriteChange,
  type SkillWriteOutcome,
} from "./domain/skills/usage/skillWriteProtocol";
export {
  type SkillRequiredConnection,
  type SkillRequiredLevel,
  type SkillConnectorOption,
  type SkillGrantLevel,
} from "./domain/skills/skillRequirements";
export { type SkillActivityView, type SkillAutoDisableReason } from "./domain/skills/skillAudit";
export {
  type SkillImportIgnored,
  type SkillImportIgnoredReason,
  type SkillImportIssue,
  type SkillImportParsed,
} from "./domain/skills/transfer/skillImport";
export {
  type SkillUploadIssue,
  type SkillUploadParse,
  type SkillUploadParsed,
} from "./domain/skills/transfer/skillUpload";
export { type SkillArchiveIssue } from "./domain/skills/transfer/skillArchive";
export { type SkillPassthrough } from "./domain/skills/content/skillPassthrough";
export { type SkillVersionRef } from "./domain/skills/usage/skillsInContext";
export { type SkillCapacityLine, type SkillImportCapacity } from "./domain/skills/skillCapacity";
export {
  type SkillScanFinding,
  type SkillScanResult,
  type SkillScanRule,
  type SkillScanTier,
} from "./domain/skills/content/skillScan";
export { type MentionableSkill } from "./domain/skills/usage/skillMentionPicker";
export { type BotSkillFailure } from "./infrastructure/client/skills/botSkillApi";
export {
  useAddOfficialSkill,
  useBotOfficialCatalog,
  useBotOfficialSkillContent,
  useBotOfficialSkills,
  useCopyOfficialSkill,
  useRemoveOfficialSkill,
  useSetOfficialSkillState,
  useBotSkill,
  useBotSkills,
  useBotSkillWritesEnabled,
  useBotSkillActivity,
  useBotSkillUsage,
  useBotSkillVersion,
  useBotSkillVersionLookups,
  type SkillVersionLookup,
  useBotSkillVersions,
  useCreateBotSkill,
  useDeleteBotSkill,
  useBotSkillRevocationPreview,
  useRevokeBotSkills,
  useExportBotSkills,
  useImportBotSkill,
  useRestoreBotSkill,
  useSetBotSkillSettings,
  useSetBotSkillState,
  useUndoBotSkillWrite,
  useUpdateBotSkill,
} from "./headless/hooks/skills/useBotSkills";
export { useSkillEditorForm } from "./headless/hooks/skills/useSkillEditorForm";
export { type SkillLibraryFilter } from "./domain/calculators/skills/skillLibraryFilter";
export { skillsRuntimeSlot, useSkillsRuntime } from "./headless/providers/skillsRuntimeSlot";
export { type OwnerSessionRef, type SkillsRuntime } from "./infrastructure/client/skillsRuntime";
