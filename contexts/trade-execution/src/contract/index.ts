// `@sigla/trade-execution/contract`：交易执行环境（委托 / 交易策略 / kill switch）的线上形状（ADR-0319 §1）。调用方（两壳 / 桌面执行器）与实现方（apps/execution）共用；
// 只许 import `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint `contract-boundary`）。
export * from "./delegationEndpoints";
export * from "./executionViews";
export * from "./tradingPolicyEndpoints";
export { API_BASE as EXECUTION_API_BASE } from "./base";
