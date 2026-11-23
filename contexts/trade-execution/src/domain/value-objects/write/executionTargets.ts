import { EXECUTION_TARGETS, type ExecutionTargetKind } from "@sigla/agent-tooling";

// 写意图的来源标注（ADR-0260 §2、ADR-0261 §9）：本 Run 调用过哪些执行端包，由服务端从 `run_tool_calls` 判，不由模型提供；
// 不是经济参数，不进 `intentHash`。审批卡据此逐行列出「本次对话用过 <执行端>」。

const TOOL_PACKAGE: Readonly<Record<ExecutionTargetKind, string>> = {
  computer: "computer__",
  desktop: "desktop__",
};

/**
 * 本 Run 落盘的 tool 名 → 用过的执行端（去重，按 {@link EXECUTION_TARGETS} 的固定顺序，卡上展示顺序稳定）。
 * 空数组 = 没用过（桌面节点上线后 `desktop__*` 自动出现在这里，本函数不用改）。
 */
export function executionTargetsOfTools(tools: readonly string[]): ExecutionTargetKind[] {
  return EXECUTION_TARGETS.filter((target) =>
    tools.some((tool) => tool.startsWith(TOOL_PACKAGE[target])),
  );
}
