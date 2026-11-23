// @sigla/agent-harness（ADR-0327 §1 / §6）：Agent 的运行循环机制——tool 钩子链与放行闸、每 Run tool 预算、上下文预算、压缩切点与阈值、
// 已加载集 LRU 与 `tool_search` 用例，以及运行循环的依赖反转端口（线程窗口 / 摘要模型 / Run 台账 / 审批路由）。只依赖 tool 契约层与审批
// 协议，React-free；`agents` SDK 的适配器在 `apps/bot`。

// —— tool 钩子链（§6）——
export { ToolHookChain } from "./hooks/toolHookChain";
export type { ToolCall, ToolCallOutcome, ToolHook, ToolHookDecision } from "./hooks/toolHookChain";

// —— 运行循环：放行闸、审批路由、端口 ——
export { RunToolGate } from "./loop/runToolGate";
export type {
  GateCall,
  InFlightCall,
  RunToolGateDeps,
  StepGate,
  ToolQuotaSpec,
} from "./loop/runToolGate";
export { ApprovalRouter } from "./loop/approvalRouter";
export type { ApprovalHandler } from "./loop/approvalRouter";
export type { RunBudgetView, RunLedger, SummaryModel, ThreadWindow } from "./loop/ports";

// —— 每 Run tool 预算 ——
export {
  CONTEXT_BUDGET_EXCEEDED_CODE,
  CONTEXT_BUDGET_EXCEEDED_RESULT,
  DEFAULT_TOOL_SEARCH_PER_RUN,
  RUN_MAX_STEPS,
  RUN_TOOL_CALL_BUDGET,
  TOOL_BUDGET_EXCEEDED_CODE,
  TOOL_BUDGET_EXCEEDED_RESULT,
  TOOL_NOT_LOADED_CODE,
  TOOL_SEARCH_LIMIT_EXCEEDED_CODE,
  toolNotLoadedResult,
  toolSearchLimitExceededResult,
} from "./budget/runBudget";

// —— 上下文预算（ADR-0242 §6）——
export {
  CONTEXT_BASELINE_TOKENS,
  effectiveContextTokens,
  MODEL_MAX_OUTPUT_TOKENS,
  RUN_CONTEXT_INCREMENT_BUDGET,
  TOOL_OUTPUT_TOKEN_LIMIT,
  TOOL_OUTPUT_TRUNCATED_MESSAGE,
  truncateToolOutput,
} from "./budget/contextBudget";
export type { ContextAnchor, TruncatedToolOutput } from "./budget/contextBudget";

// —— 压缩算法：切点与阈值（记录、约束账本、摘要校验留核心）——
export { planCompactionCut, SOFT_COMPACTION_MIN_FREED_TOKENS } from "./compaction/compactionCut";
export type { CompactionCut, CompactionPathRow } from "./compaction/compactionCut";
export {
  contextThresholdsFor,
  contextThresholdsValid,
  DEFAULT_CONTEXT_THRESHOLDS,
} from "./compaction/contextThresholds";
export type { ContextThresholds, ContextThresholdsConfig } from "./compaction/contextThresholds";

// —— 已加载集 LRU 与 `tool_search` 用例（ADR-0294 §5 / §6）——
export { admitLoadedTools, DEFAULT_LOADED_TOOL_LIMITS } from "./loaded/loadedToolSet";
export type {
  LoadedToolAdmission,
  LoadedToolEntry,
  LoadedToolLimits,
} from "./loaded/loadedToolSet";
export { runToolSearch } from "./loaded/toolSearch";
export type { ToolSearchLoadedState, ToolSearchOutcome } from "./loaded/toolSearch";
