// `@sigla/strategy/contract`：apps/strategy 的线上形状（ADR-0319 §1）——路由版本前缀、HTTP 端点描述符（两壳调用）与 bot → strategy
// 的命名 RPC 契约 `StrategyRpc`，调用方与实现方共用（strategy → bot 的 `StrategyWriteRpc` 随 SIG-90 下线）。只许 import
// `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint `contract-boundary`）。
export * from "./base";
export * from "./definitionViews";
export * from "./deploymentViews";
export * from "./liveStartViews";
export * from "./overviewViews";
export * from "./rpcResults";
export * from "./strategyViews";
export { strategyRpcContract, type StrategyRpcContractDescriptor } from "./strategyRpc";
export { liveWriteOutcomeWireSchema, liveWriteRequestWireSchema } from "./liveWriteWire";
export * from "./backtestEndpoints";
export * from "./deploymentEndpoints";
export * from "./scriptEndpoints";
export * from "./deploymentExamples";
export * from "./examples";
