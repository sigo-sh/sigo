// `@sigla/routines/contract`：Routine 与 webhook的线上形状（ADR-0319 §1）。调用方（两壳 / 桌面执行器）与实现方（apps/bot）共用；
// 只许 import `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint `contract-boundary`）。
export * from "./routineEndpoints";
export * from "./routineInputs";
export * from "./routineViews";
