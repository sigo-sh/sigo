// 每 Run 的 tool 调用预算（PRD「每 Run ≤ 12 次 tool 调用」）：跨包统一，由 `RunToolGate` 在放行前守，与具体 tool 无关。

/** 每个 Run 最多执行的 tool 调用数；第 13 次起被拒、模型改用已有数据作答。 */
export const RUN_TOOL_CALL_BUDGET = 12;

/**
 * 每 Run 的模型调用上限：tool 预算之外多留几步给模型收到「预算用完」后作答。若模型无视提示一直调到步数用尽、最后没给回答，
 * Run 记 `tool_budget_exceeded`。Worker 的 Think 装配与行为 eval（SIGLA-1839）共用。
 */
export const RUN_MAX_STEPS = RUN_TOOL_CALL_BUDGET + 4;

/** 第 13 次起的 tool 调用不执行，模型拿到这个结果（不是错误：它该据此收尾作答）。 */
export const TOOL_BUDGET_EXCEEDED_CODE = "tool_budget_exceeded";
export const TOOL_BUDGET_EXCEEDED_RESULT = {
  error: TOOL_BUDGET_EXCEEDED_CODE,
  message: `The tool call budget for this run (${RUN_TOOL_CALL_BUDGET} calls) is used up. Do not call any more tools; answer now using the data you already have, and say if something could not be checked.`,
} as const;

/**
 * 单 Run 增量预算（ADR-0242 §6，SIGLA-2006）用尽后的 tool 调用不执行，模型拿到这个结果：做法同 tool 次数预算，最后没作答同样记
 * `tool_budget_exceeded`。
 */
export const CONTEXT_BUDGET_EXCEEDED_CODE = "context_budget_exceeded";
export const CONTEXT_BUDGET_EXCEEDED_RESULT = {
  error: CONTEXT_BUDGET_EXCEEDED_CODE,
  message:
    "This run has already read as much data as fits in its context budget. Do not call any more tools; answer now using the data you already have, and say if something could not be checked.",
} as const;

/**
 * `tool_search` 不占上面的预算，单独每 Run 至多 N 次（ADR-0294 §5：自加 MCP 要「搜到名字 → 指名加载」两步，原 3 次改 5 次）；超了的不执行。
 * N 取 KV `BOT_CONFIG.quota.toolSearchPerRun`（核心配置 `toolSearchPerRunOf` 解析），读失败 / 缺键 / 形状不对用这个缺省值。
 */
export const DEFAULT_TOOL_SEARCH_PER_RUN = 5;

export const TOOL_SEARCH_LIMIT_EXCEEDED_CODE = "tool_search_limit_exceeded";

export function toolSearchLimitExceededResult(limit: number) {
  return {
    error: TOOL_SEARCH_LIMIT_EXCEEDED_CODE,
    message: `tool_search can be used at most ${String(limit)} times per run and that limit is reached. Use the tools you already have; if none fits, answer with what you know and say what could not be checked.`,
  } as const;
}

export const TOOL_NOT_LOADED_CODE = "tool_not_loaded";

/**
 * 调用了本 Run 可加载、但还没加载的延迟 tool（ADR-0294 §7）：原生延迟传输下定义随请求发出，provider 不拦（强制 `tool_choice` 照样出调用），
 * 由 Sigla 拒掉、不执行不落盘。自加 MCP 的污染因此只能来自一次 `tool_search` 加载。
 */
export function toolNotLoadedResult(tool: string) {
  return {
    error: TOOL_NOT_LOADED_CODE,
    message: `${tool} is not loaded. Load it with tool_search (names: ["${tool}"]) first, then call it.`,
  } as const;
}
