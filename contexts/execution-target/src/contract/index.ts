// `@sigla/execution-target/contract`：执行端（云电脑 + 桌面节点：HTTP 端点与节点 WS 帧）的线上形状（ADR-0319 §1）。调用方（两壳 / 桌面执行器）与实现方（apps/bot）共用；
// 只许 import `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint `contract-boundary`）。
export * from "./computerEndpoints";
export * from "./computerViews";
export * from "./desktopEndpoints";
export * from "./desktopNodeFrames";
export * from "./sockets";
export { API_BASE as EXECUTION_TARGET_API_BASE } from "./base";
