// `@sigla/trade-execution/server`：Worker 壳（apps/bot，日后 apps/execution）消费的门。无 React / 无 zustand。
// 本门是 `.` 的超集：再加策略闸、委托 / 执行账本实体、venue 封闭集合与 HL 写协议的线上形状；SIG-87 起再加用例类与 deps 类型、
// 写管线端口（`WriteOriginClaimsReader` 等，由 bot 实现）、自有表的仓储与迁移集、HL 适配器与 HL tool 包。

export * from "./contract";

export * from "./domain/calculators/write/deploymentOverrideGate";
export * from "./domain/calculators/write/routineAutoTradeBudget";
export * from "./venues/hl/calculators/strategyWriteOutcome";
export * from "./domain/calculators/write/tradingUsage";
export * from "./domain/calculators/write/webhookSignalGate";
export * from "./domain/calculators/write/writePolicyGate";
export * from "./domain/entities/delegation";
export * from "./domain/entities/liveDeploymentGrant";
export * from "./domain/entities/liveDeploymentReport";
export * from "./domain/value-objects/write/liveDeploymentIntent";
export * from "./domain/calculators/write/liveDeploymentGate";
export * from "./domain/entities/tradingPolicy";
export * from "./domain/entities/tradingPolicySchema";
export * from "./domain/entities/venueExecution";
export * from "./domain/value-objects/agentAuthorization";
export * from "./domain/value-objects/venue";
export * from "./domain/value-objects/write/executionTargets";
export * from "./venues/hl/protocol/hlCancelProtocol";
export * from "./venues/hl/protocol/hlOrderProtocol";
export * from "./venues/hl/protocol/hlPositionSettingsProtocol";
export * from "./venues/hl/protocol/hlPositionTpslProtocol";
export * from "./domain/value-objects/write/tradingPolicyProtocol";
export * from "./domain/value-objects/write/routineGrantProtocol";
export * from "./domain/value-objects/write/webhookSignalReasons";
export * from "./domain/value-objects/write/writeClaims";
export * from "./venues/hl/protocol/hlModifyProtocol";
export * from "./venues/hl/protocol/hlOrdersProtocol";
export * from "./venues/hl/protocol/hlTwapProtocol";

// —— 写管线：venue 无关骨架与端口（ADR-0320 §2，bot 实现端口并注入）——
export * from "./application/write/core/writePorts";
export * from "./application/write/core/WritePipeline";
export { readRoutineAutoTradeBudget } from "./application/write/core/routineAutoTradeReader";
export { readTradingUsage } from "./application/write/core/tradingUsageReader";
export * from "./application/write/TradingPolicyService";
export * from "./application/write/HlStrategyWrites";
// 策略实盘写的幂等键 / cloid 算法与请求形状（strategy 声明）：核心的写管线测试经这里取，核心不直接依赖 strategy（SIG-145）。
export { liveCloidOf, liveWriteKeyOf } from "@sigla/strategy/server";
export type { LiveWriteRequest } from "@sigla/strategy/server";

// —— 委托授权 ——
export * from "./application/delegation/DelegationService";
export { deriveDelegationKek } from "./infrastructure/crypto/delegationKeyCustody";
export type { DelegateAccount } from "./infrastructure/crypto/delegationKeyCustody";
export * from "./infrastructure/crypto/agentAuthorizationAttestation";

// —— 自有表（`te_` 前缀）的仓储与迁移集：所有者 DO 的组合根并进自己的库 ——
export * from "./infrastructure/sqlite/migrationSets";
export * from "./infrastructure/sqlite/tradeExecutionDatabase";
export type { DelegationRepository } from "./infrastructure/sqlite/repositories/DelegationRepository";
export type { RoutineTradeGrantRepository } from "./infrastructure/sqlite/repositories/RoutineTradeGrantRepository";
export type { TradingPolicyRepository } from "./infrastructure/sqlite/repositories/TradingPolicyRepository";
export type { VenueExecutionRepository } from "./infrastructure/sqlite/repositories/VenueExecutionRepository";

// —— venues/hl：HL 写管线、执行网关、读口与 HL tool 包 ——
export * from "./venues/hl/write/core/HlWritePipeline";
export * from "./venues/hl/write/core/hlOrderPorts";
export * from "./venues/hl/write/core/hlWriteLane";
export * from "./venues/hl/write/core/meteredHlOrderGateway";
export * from "./venues/hl/write/HlOrderPipeline";
export * from "./venues/hl/write/HlOrdersPipeline";
export * from "./venues/hl/write/HlCancelPipeline";
export * from "./venues/hl/write/HlModifyPipeline";
export * from "./venues/hl/write/HlPositionTpslPipeline";
export * from "./venues/hl/write/HlIsolatedMarginPipeline";
export * from "./venues/hl/write/HlLeveragePipeline";
export * from "./venues/hl/write/HlTwapPipeline";
export * from "./venues/hl/infrastructure/hlOrderExecution";
export * from "./venues/hl/infrastructure/hlAgentApproval";
export * from "./venues/hl/infrastructure/hlReaders";
export * from "./venues/hl/read/hlReaders";
export * from "./venues/hl/read/HlReadService";
export * from "./venues/hl/read/hlLeaderboardReads";
export * from "./venues/hl/read/ownerAccount";
export * from "./venues/hl/tools/hlConnector";
export * from "./venues/hl/tools/hlLeaderboard";
export * from "./venues/hl/tools/hlTrader";
export * from "./venues/hl/calculators/placeOrdersMax";

// —— 交易执行环境（SIG-88，ADR-0320 §1 / §2 / §5）：`apps/execution` 装配、bot / strategy 经写意图端口调 ——
export * from "./application/TradeExecutionEnvironment";
export * from "./application/port/TradeExecutionPort";
export * from "./application/approval/ExecutionApprovals";
export * from "./application/approval/approvalProjection";
export * from "./domain/entities/executionApproval";
export * from "./domain/value-objects/executionEvents";
export * from "./domain/value-objects/write/writeOrigin";
export type { WriteAuditEvent } from "./infrastructure/sqlite/repositories/WriteAuditRepository";
export * from "./venues/hl/infrastructure/hlInfoWeight";
export { venueWriteApprovalKindSpec } from "./domain/value-objects/write/venueWriteApprovalTtl";
export type { HlThreadCard } from "./venues/hl/cards/hlThreadCards";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { HL_READ_TOOL_NAMES } from "./venues/hl/tools/hlToolNames";
export { HL_THREAD_CARD_KINDS } from "./venues/hl/cards/hlThreadCards";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { VENUE_WRITE_APPROVAL_TTL_MS } from "./domain/value-objects/write/venueWriteApprovalTtl";
