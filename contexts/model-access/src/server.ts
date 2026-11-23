export type { AddModelCredentialInput } from "./infrastructure/sqlite/repositories/ModelCredentialRepository";
// —— 模型凭证（BYOK，SIGLA-1655）：用例服务 + ResolveModel 端口 + 信封加密 + provider 适配 ——
export {
  AddCredentialInputSchema,
  AddCustomEndpointInputSchema,
  DiscoverModelsInputSchema,
  ModelCredentialService,
  RemoveCredentialInputSchema,
  RotateCredentialInputSchema,
  SetModelSlotsInputSchema,
} from "./application/model/ModelCredentialService";
export type {
  AddCustomEndpointInput,
  CredentialFailure,
  CredentialView,
  DiscoverModelsInput,
  DiscoverModelsResult,
  CredentialWriteResult,
  ModelCredentialServiceDeps,
  ResolveModel,
  ResolvedModel,
  AddCredentialInput,
  CredentialRemoveResult,
  ModelSlotsWriteResult,
  RemoveCredentialInput,
  RotateCredentialInput,
  SetModelSlotsInput,
} from "./application/model/ModelCredentialService";
// —— 模型接入（ADR-0239）：hosted / byok 判定、托管解析与平台额度扣账 ——
export {
  ModelAccessService,
  SetModelAccessInputSchema,
} from "./application/model/ModelAccessService";
export type {
  AccessCandidate,
  AccessModel,
  HostedAllowancePort,
  HostedPreflight,
  ModelAccessRejection,
  ModelAccessResolution,
  ModelAccessServiceDeps,
  SelectModeResult,
  SetModelAccessInput,
} from "./application/model/ModelAccessService";
export { DEFAULT_HOSTED_ROUTES, hostedRoutesOf } from "./domain/value-objects/model/hostedRouting";
export type {
  HostedCandidate,
  HostedPurpose,
  HostedPurposeRoutes,
  HostedRoutes,
  HostedTier,
} from "./domain/value-objects/model/hostedRouting";
export { hostedEntitlementOf } from "./domain/calculators/allowance/hostedEntitlement";
export type { HostedEntitlement } from "./domain/calculators/allowance/hostedEntitlement";
// 平台软闸（ADR-0239 §8 / ADR-0255 §8，SIGLA-1951 / SIGLA-2202）：apps/bot 的聚合 cron 与余额告警 cron 用。
export {
  costMicroUsd,
  dailyBudgetExceeded,
  providerBalanceVerdict,
} from "./domain/calculators/allowance/hostedCircuit";
export type {
  ProviderBalanceThresholds,
  ProviderBalanceVerdict,
} from "./domain/calculators/allowance/hostedCircuit";
export { fetchBalance } from "./infrastructure/model-providers/fetchBalance";
// `createLanguageModel`：apps/bot 的行为 eval（SIGLA-1839）按 `provider/modelId` 换被测模型，与生产同一 adapter。
export { createLanguageModel } from "./infrastructure/model-providers/providerClient";
export type {
  ProviderBaseUrls,
  ProviderTransport,
} from "./infrastructure/model-providers/providerClient";
export { classifyProviderError } from "./infrastructure/model-providers/classifyProviderError";
export type { ProviderErrorResponse } from "./infrastructure/model-providers/classifyProviderError";
export { keyFailuresOf, slotsUsing } from "./domain/calculators/allowance/keyFailures";
export { credentialStatusFor } from "./domain/value-objects/model/modelError";
export type { CredentialBalance } from "./domain/value-objects/model/credentialBalance";
export { formatBalanceAmounts } from "./domain/value-objects/model/credentialBalance";
export {
  ENABLED_PROVIDERS,
  isCatalogModel,
  isNoTrainingProvider,
  summaryModelIdOf,
  isProviderEnabled,
  MODEL_CATALOG,
  OFFERED_MODEL_CATALOG,
  providerCatalog,
  providerDisplayName,
} from "./domain/value-objects/model/modelCatalog";
export { contextHasCustomOutput } from "./domain/calculators/modelOrigin";
export type {
  CatalogModel,
  ModelPricing,
  ProviderCatalog,
} from "./domain/value-objects/model/modelCatalog";
export { estimateModelCostUsd } from "./domain/calculators/usage/estimateModelCost";
export type { ModelCallTokens } from "./domain/calculators/usage/estimateModelCost";
export { catalogPricing } from "./domain/value-objects/model/modelCatalog";
export { ModelCallError } from "./infrastructure/model-providers/modelCallError";
export {
  failoverLanguageModel,
  type FailoverCandidate,
} from "./infrastructure/model-providers/failoverLanguageModel";
export {
  meteredLanguageModel,
  runUsageMiddleware,
  usageDelta,
} from "./infrastructure/model-providers/runUsageMiddleware";
export type { RunUsageMiddlewareOptions } from "./infrastructure/model-providers/runUsageMiddleware";
export { modelContextWindow } from "./domain/value-objects/model/modelCatalog";
// —— tool 传输（ADR-0294 §7，SIGLA-2389）：原生延迟加载或 `activeTools` ——
export { toolTransportModel } from "./infrastructure/model-providers/toolTransportModel";

// —— 自有表（`model_` 前缀，SIG-141）：迁移集与 repository 工厂，组合根（apps/bot）与核心的所有者库装配用 ——
export { MODEL_ACCESS_MIGRATIONS } from "./infrastructure/sqlite/migrationSets";
export {
  createModelAccessRepositories,
  openModelAccessDatabase,
} from "./infrastructure/sqlite/modelAccessDatabase";
export type {
  ModelAccessDatabaseOptions,
  ModelAccessRepositories,
} from "./infrastructure/sqlite/modelAccessDatabase";
export type { ModelAccessRepository } from "./infrastructure/sqlite/repositories/ModelAccessRepository";
export type { ModelCredentialRepository } from "./infrastructure/sqlite/repositories/ModelCredentialRepository";
export type { ModelSlotRepository } from "./infrastructure/sqlite/repositories/ModelSlotRepository";

// —— 拒绝原因与凭证闸 ——
export { credentialRejectReason } from "./domain/value-objects/model/accessRejection";
export type { ModelRejectReason } from "./domain/value-objects/model/accessRejection";

// —— 实体 ——
export type {
  CustomEndpointCredential,
  ModelCredential,
  ModelSlotChoice,
  ModelSlots,
  PresetModelCredential,
} from "./domain/entities/modelCredential";
export type { RunUsageDelta } from "./infrastructure/model-providers/runUsageMiddleware";

// —— 模型路由（ADR-0327 §6）：纯函数，`ThinkAgentRuntime` / 核心准入闸只经它判用途 / 准入 / 候选 ——
export {
  byokSummaryModelId,
  hostedCandidates,
  hostedPurposeOf,
  modelAdmission,
  routeNoTraining,
  routeOrigin,
} from "./domain/routing/ModelRoute";
export type {
  HostedRouteInput,
  ModelAdmissionInput,
  ModelAdmissionRejection,
  RouteCredential,
} from "./domain/routing/ModelRoute";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { isSubscriptionProvider } from "./domain/value-objects/model/modelCatalog";
