// @sigla/agent-tooling（ADR-0327 §1 §3）：Agent 的 tool 契约层。事实表（开放的影响 / 能力门 / `ext`）、注册断言与可见集计算、
// 卡片 kind 登记、文本信任、传输与读网络。React-free；两壳与 Worker 都消费。具体能力的 tool 定义不在这里，随能力走。

export { RUN_SOURCES, RunSourceSchema } from "./runSource";
export type { RunSource } from "./runSource";
export {
  estimateThreadTokens,
  estimateTokens,
  textWeight,
  toTokens,
  valueText,
} from "./tokenEstimate";
export type { EstimableMessage, EstimablePart } from "./tokenEstimate";
export {
  APPROVAL_LEDGER_MESSAGE_PREFIX,
  APPROVAL_RECEIPT_MESSAGE_PREFIX,
  COMPACTION_PRELUDE_MESSAGE_PREFIX,
} from "./syntheticMessageIds";
export {
  RUN_FAILURE_REASONS,
  RUN_STATUSES,
  RunFailureReasonSchema,
  RunStatusSchema,
} from "./runVocab";
export type { RunFailureReason, RunStatus } from "./runVocab";

export {
  approvalKindOf,
  capabilityGate,
  effectLabel,
  insertToolsAfter,
  recoveryOf,
} from "./toolFacts";
export type {
  BuiltinToolLayer,
  BuiltinToolPack,
  CapabilityGate,
  ToolCallTaint,
  ToolContract,
  ToolEffect,
  ToolFacts,
  ToolLayer,
  ToolNetwork,
  ToolRecovery,
} from "./toolFacts";

export {
  CONNECTOR_TOOL_TOKEN_LIMIT,
  LOADED_TOKEN_LIMIT,
  LOADED_TOOL_LIMIT,
  RESIDENT_TOKEN_LIMIT,
  RESIDENT_TOOL_LIMIT,
  toolDefinitionTokens,
  toolInputJsonSchema,
} from "./toolDefinition";

export {
  APP_RECORD_TEXT_PREFIXES,
  COMPACTION_PRELUDE_HEADER,
  isCompactionPreludeText,
} from "./appRecordText";

export { CardKindError, cardKindSet, registerCardKinds } from "./cardKinds";
export type { CardKindRegistration } from "./cardKinds";

export {
  declaredTrustOf,
  defOf,
  EMAIL_TEXT_PATTERN,
  emailText,
  innerOf,
  passesSymbolWhitelist,
  patternText,
  structuredText,
  SYMBOL_FALLBACK_MAX_CHARS,
  SYMBOL_TEXT_PATTERN,
  symbolPatternOf,
  symbolText,
  TEXT_TRUST,
  undeclaredTextFields,
  UNTRUSTED_TEXT_DEFAULT_MAX_CHARS,
  untrustedText,
} from "./textTrust";
export type { TextTrust, TextTrustMeta } from "./textTrust";

export {
  groupWildcardId,
  searchTools,
  TOOL_SEARCH_DESCRIPTION_MAX_CHARS,
  TOOL_SEARCH_LIST_MAX_CHARS,
  TOOL_SEARCH_MAX_HITS,
  TOOL_SEARCH_MAX_NAMES,
  TOOL_SEARCH_NAME,
  toolSearchDescription,
  ToolSearchInputSchema,
  toolSearchListing,
} from "./toolSearch";
export type { SearchableTool, ToolSearchGroup, ToolSearchInput } from "./toolSearch";

export {
  ANTHROPIC_MESSAGES_PROTOCOL,
  exposureActiveTools,
  planToolExposure,
  toolTransportOf,
} from "./toolTransport";
export type { ProviderCapability, ToolExposure, ToolTransport } from "./toolTransport";

export { resolveReadNetwork } from "./readNetwork";

export { connectorGrantsKey } from "./connectorGrants";
export type { ConnectorAccess, ConnectorGrants } from "./connectorGrants";

export type {
  ConnectorAuth,
  ConnectorDataUse,
  ConnectorImplementation,
  ConnectorKind,
  ConnectorManifest,
  ConnectorOAuth,
  ConnectorSource,
  McpCatalogOverlay,
  McpOverlayTool,
} from "./connectorManifest";

export {
  attachmentContractViolations,
  CONNECTOR_ATTACHMENTS_FIELD,
  CONNECTOR_ATTACHMENTS_MAX,
  ConnectorAttachmentsSchema,
  hasArtifactAttachments,
} from "./connectorAttachments";

export { createToolRegistry, isConnectorManifest, ToolRegistryError } from "./toolRegistry";
export type {
  FactsExtension,
  ToolAssertionSubject,
  ToolGates,
  ToolRegistration,
  ToolRegistry,
  ToolRegistryOptions,
  ToolScope,
} from "./toolRegistry";

// —— tool 输出的公共原语（SIG-87 从 bot 下沉：bot 的 tool 与 trade-execution 的 HL tool 包共用）——

// 污染来源词表与判定（ADR-0292 §1）
export {
  mergeTaintSources,
  parseTaintSources,
  TAINT_SOURCE_KINDS,
  TAINT_SOURCE_REF_MAX_CHARS,
  TAINT_SOURCES_MAX,
  taintRef,
  taintsContext,
  taintSourceDetails,
  TaintSourceSchema,
  TaintSourcesSchema,
  UNATTRIBUTED_TAINT_SOURCE,
} from "./taintSource";
export type { TaintSource, TaintSourceKind } from "./taintSource";

// untrusted 包装（ADR-0220 §3）与它依赖的链接工具 / 网页 tool 线上契约
export {
  containsUntrustedContent,
  stripTrustMarkers,
  toUntrustedResult,
  untrustedCloseMarker,
  untrustedOpenMarker,
  unwrapUntrustedContent,
  wrapUntrustedContent,
} from "./untrustedContent";
export type { WebPage } from "./untrustedContent";
export { extractWebUrls, isWebUrl, normalizeWebUrl, webDomainOf } from "./webLinks";
export type { WebUrlMatch } from "./webLinks";
export { WEB_SEARCH_MODES, WEB_TOOL_ERROR_CODES, WEB_TOOL_NAMES } from "./webProtocol";
export type {
  UntrustedWebItem,
  UntrustedWebResult,
  WebSearchMode,
  WebToolErrorCode,
  WebToolErrorResult,
  WebToolName,
  WebToolResult,
} from "./webProtocol";

// 给 LLM 的数字出口（只做精度落地）
export { hlDecimal, ratioToPct, toPct, toUsd } from "./toolNumbers";

// connector 读 tool 的统一外壳与公共错误（ADR-0219 §3 / §5）
export {
  COMMON_TOOL_ERROR_CODES,
  connectorErrorCodes,
  ConnectorToolError,
  SERVICE_CONNECTOR_ERROR_CODES,
  toConnectorToolFailure,
} from "./connectorErrors";
export type {
  CommonToolErrorCode,
  ConnectorToolFailure,
  ServiceConnectorErrorCode,
} from "./connectorErrors";
export {
  buildConnectorReadOutput,
  connectorEnvelopeShape,
  serviceEnvelopeShape,
  TOOL_NETWORKS,
  TruncatedSchema,
} from "./connectorOutput";
export type {
  ConnectorEnvelope,
  ConnectorReadOrigin,
  ConnectorReadOutput,
  Truncated,
} from "./connectorOutput";

export { CONFIRMATION_CARD_GUIDANCE } from "./confirmationCard";

export { CONNECTOR_PROXY_MAX_CALLS, ConnectorCallSummarySchema } from "./connectorCallSummary";
export type { ConnectorCallSummary } from "./connectorCallSummary";

export {
  COMPUTER_FEATURE_KEY,
  entitlementLapsed,
  EntitlementSnapshotSchema,
  FREE_PLAN_KEY,
  HOSTED_FEATURE_KEYS,
} from "./entitlementSnapshot";
export type { EntitlementSnapshot } from "./entitlementSnapshot";

export {
  CREDENTIAL_STATUSES,
  CredentialStatusSchema,
  MODEL_ACCESS_MODES,
  MODEL_ERROR_CODES,
  MODEL_ORIGINS,
  MODEL_PROVIDERS,
  MODEL_SLOTS,
  ModelAccessModeSchema,
  ModelOriginSchema,
  ModelProviderSchema,
  ModelSlotSchema,
  PRESET_PROVIDERS,
  PROVIDER_REGIONS,
  PresetProviderSchema,
  ProviderRegionSchema,
  chatKeyFailure,
  modelOriginOfProvider,
} from "./modelVocab";
export type {
  CredentialStatus,
  KeyFailure,
  ModelAccessMode,
  ModelErrorCode,
  ModelOrigin,
  ModelProvider,
  ModelSlot,
  PresetProvider,
  ProviderRegion,
} from "./modelVocab";
export { NO_TRAINING_WITHHELD_TEXT } from "./noTrainingText";
export { callKey } from "./callKey";

// —— 策略脚本 tool 的线上词表（SIG-145，ADR-0327 §1）：tool 名、卡片形状与错误码词表。零依赖，核心的线程读模型 / 审批读模型与
// 两壳只认这份；tool 定义、用例与出参 zod 在 `@sigla/strategy/server`（strategy 依赖本包，核心不依赖 strategy）。
export { DecimalText, StrategyBacktestSampleSchema } from "./strategyBacktestSample";
export type { StrategyBacktestSampleComparison } from "./strategyBacktestSample";
export {
  STRATEGY_DEPLOYMENT_ACTIONS,
  STRATEGY_DEPLOYMENT_ERROR_CODES,
  STRATEGY_DEPLOYMENT_FAILURE_CODES,
  STRATEGY_DEPLOYMENT_MODES,
  STRATEGY_INTERVALS,
  STRATEGY_STOP_POSITIONS,
} from "./strategyCards";
export type {
  StrategyBacktestCard,
  StrategyBacktestCardError,
  StrategyDeploymentAction,
  StrategyDeploymentCard,
  StrategyDeploymentMode,
  StrategyInterval,
  StrategyStopPosition,
} from "./strategyCards";
export { STRATEGY_DEPLOYMENT_TOOL_NAMES, STRATEGY_TOOL_NAMES } from "./strategyToolNames";
export type { StrategyDeploymentToolName, StrategyToolName } from "./strategyToolNames";

export {
  CHAT_SKILL_MENTIONS_FIELD,
  LOADED_SKILL_ORIGINS,
  LoadedSkillVersionSchema,
  LoadedSkillVersionsSchema,
  MAX_SKILL_MENTIONS,
  mergeLoadedSkills,
  MESSAGE_SKILL_REFS_METADATA_KEY,
  parseSkillsInContext,
  SKILL_ID_PATTERN,
  SKILL_ORIGINS,
  SKILL_TRUSTS,
  SkillRefSchema,
  SKILLS_IN_CONTEXT_MAX,
  SkillsInContextSchema,
  skillVersionKey,
} from "./skillVocab";
export type {
  LoadedSkillOrigin,
  LoadedSkillVersion,
  SkillInContext,
  SkillOrigin,
  SkillRef,
  SkillTrust,
} from "./skillVocab";

export { EXECUTION_TARGETS, RUN_ENTRIES } from "./writeOriginVocab";
export type { ExecutionTargetKind, RunEntry, WriteIntentSource } from "./writeOriginVocab";

export {
  APPROVAL_RECEIPTS_METADATA_KEY,
  approvalAuthorityOf,
  approvalCallsOf,
  approvalIndexOf,
  approvalSettledOf,
  awaitingApprovalIdOf,
  executionTargetsOf,
  readThirdPartyTextOf,
  receiptsOn,
  skillsInContextOutputOf,
  taintSourcesOf,
  toolReceiptsOf,
} from "./approvalThread";
export type {
  ApprovalCallBase,
  ApprovalCardStatus,
  ApprovalThreadIndex,
  ApprovalThreadReceipt,
} from "./approvalThread";

export {
  inferredOf,
  inReceiptOrder,
  inToolCallOrder,
  proposalCallsOf,
  proposalOutcomeOf,
  proposalReceiptsOf,
} from "./proposalCards";
export type {
  ProposalCall,
  ProposalCardBase,
  ProposalReceiptCall,
  ProposalRejectionOf,
  ProposalSettlement,
  ProposalStatus,
} from "./proposalCards";

export { getToolName, isToolUIPart } from "./toolParts";

export { threadCardKey, threadCardsOf, threadCardSummary } from "./threadCards";
export type {
  ThreadCardKind,
  ThreadCardKinds,
  ThreadCardRegistry,
  UnknownThreadCard,
} from "./threadCards";
export type { ThreadSideFrame } from "./threadSideFrames";
export { countText } from "./countText";
