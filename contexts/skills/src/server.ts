// @sigla/skills 的 `/server` 门（Worker 壳与核心的服务端代码，无 React）：`/shell` 的超集 + 用例、仓储、tool 包、迁移集。
export {
  SkillService,
  type SkillPinnedVersion,
  type SkillReadOutcome,
  type SkillSaveResult,
  type SkillBotWriteAdmission,
  type SkillBotWriteIntentRejection,
  type SkillUndoResult,
} from "./application/skills/SkillService";
export {
  type SkillRevocationOutcome,
  type SkillThreadRef,
  type SkillWriteRejection,
  type SkillBotActor,
  SkillRepository,
} from "./infrastructure/sqlite/repositories/skills/SkillRepository";
export {
  DEFAULT_READ_SKILL_PER_RUN,
  READ_SKILL_TOOL,
  readSkillError,
  readSkillPerRunOf,
} from "./domain/tools/readSkillTool";
export {
  SAVE_SKILL_AWAITING_APPROVAL_OUTPUT,
  saveSkillAwaitingOutput,
  saveSkillAutoWriteOutput,
  saveSkillRejectedOutput,
  skillWritePlatformRule,
  skillWrittenResult,
  skillWriteIntentName,
  skillWriteIntentOrigin,
} from "./domain/tools/saveSkillTool";
export { type SkillRepositoryOptions } from "./infrastructure/sqlite/repositories/skills/skillStoreTypes";
export { SKILLS_MIGRATIONS } from "./infrastructure/sqlite/migrationSets";
export {
  createSkillsRepositories,
  openSkillsDatabase,
  type SkillsDatabaseOptions,
  type SkillsRepositories,
} from "./infrastructure/sqlite/skillsDatabase";
export { type SkillServiceDeps } from "./application/skills/skillServiceTypes";
export {
  type SkillApprovalFacts,
  type SkillApprovalReadPort,
  type SkillAuditEventFacts,
  type SkillAuditStage,
  type SkillHostPort,
  type SkillRunFacts,
  type SkillRunReadPort,
} from "./domain/skills/skillHostPorts";
export {
  SKILL_WRITES_GATE,
  SKILLS_AVAILABLE_GATE,
  SKILLS_TOOL_PACK,
} from "./domain/tools/skillsToolPack";
export { type SkillWriteAwaitingOutput } from "./domain/skills/usage/skillWriteProtocol";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export {
  type OfficialSkillContentView,
  type OfficialSkillCopyRequest,
  OfficialSkillCopyRequestSchema,
  type OfficialSkillEntry,
  type OfficialSkillStateRequest,
  OfficialSkillStateRequestSchema,
  type OfficialSkillWriteError,
  type SkillAutoDisabled,
  type SkillCreateRequest,
  SkillCreateRequestSchema,
  type SkillDetail,
  type SkillImportRequest,
  SkillImportRequestSchema,
  type SkillLibrarySettings,
  SkillLibrarySettingsSchema,
  type SkillLibrarySnapshot,
  type SkillRestoreRequest,
  SkillRestoreRequestSchema,
  type SkillStateError,
  type SkillStateRequest,
  SkillStateRequestSchema,
  type SkillUpdateRequest,
  SkillUpdateRequestSchema,
  type SkillVersionSummary,
  normalizeCatalogDescription,
} from "./domain/skills/skillProtocol";
export { SKILL_ROUTINE_PLATFORM_RULE } from "./domain/skills/skillProtocol";
export {
  SAVE_SKILL_TOOL,
  type SaveSkillOutput,
  type SkillBotWriteRejection,
} from "./domain/skills/usage/skillWriteProtocol";
export {
  SKILL_PLATFORM_RULE,
  type SkillCatalogEntry,
  skillCatalogSection,
} from "./domain/skills/skillCatalog";
export { type SkillActivityView } from "./domain/skills/skillAudit";
export { type SkillExportFile } from "./domain/skills/transfer/skillExport";
export {
  type SkillRevocationPreview,
  type SkillRevocationRequest,
  SkillRevocationRequestSchema,
  type SkillRevocationRoot,
  SkillRevocationRootSchema,
} from "./domain/skills/skillLineage";
export { UNTRUSTED_SKILL_PLATFORM_RULE, wrapUntrustedSkillText } from "./domain/skills/skillTrust";
export { historyWithSkillMentions } from "./domain/calculators/skills/skillMentions";
export {
  officialPlatformVersion,
  officialPreinstalledKeys,
  officialSkill,
} from "./domain/skills/official/officialSkills";
export { parseSkillMentionIds, skillRefsOfMetadata } from "./domain/skills/usage/skillMention";
export { projectedReadSkillRefs, skillsInContextOf } from "./domain/skills/usage/skillsInContext";
export { removeSkillReadCopies } from "./domain/skills/skillRemoval";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { officialSkillEntryId } from "./domain/skills/official/officialSkills";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { NO_TRAINING_CONNECTOR_IDS } from "./domain/skills/content/skillNoTraining";
