import {
  DEFAULT_TOOL_SEARCH_PER_RUN,
  RunToolGate,
  ToolHookChain,
  toolSearchLimitExceededResult,
  truncateToolOutput,
  type RunBudgetView,
  type RunLedger,
  type ToolCall,
  type ToolHook,
} from "@sigla/agent-harness";
import { TOOL_SEARCH_NAME } from "@sigla/agent-tooling";
import {
  RUN_THREAD_SEARCH_BUDGET,
  THREAD_SEARCH_LIMIT_EXCEEDED_RESULT,
  THREAD_SEARCH_TOOL,
  toolTaintSources,
  type RunToolCall,
} from "@sigla/bot/server";
import { DEFAULT_READ_SKILL_PER_RUN, READ_SKILL_TOOL, readSkillError } from "@sigla/skills/server";

import type { ThinkRuntimeDeps } from "./deps";
import type { RunContext, ThinkToolCall, ThinkToolGate, ToolCallNotes } from "./runContext";

// tool 钩子链的 Think 装配（ADR-0327 §6）：放行闸（可见性复核 / 预算 / 配额 / 增量预算 / 放行登记）由 harness 提供，这里注册核心的钩子——
// 输出截断（单 tool 8K，ADR-0242 §6）、惰性内容检查的出处记录（SIGLA-2395）、执行后落盘（调用记录 + 污染上报 + 预算扣减）。

/** 执行入口（AI SDK 的 tool `execute`）知道的调用：没有 operation id。 */
export interface ThinkOutputCall extends ToolCall {
  readonly session: string;
}

export type ThinkToolChain = ToolHookChain<ThinkToolCall, ThinkOutputCall>;

/** Run 台账的放行读口：同一次调用在链上被读几次，按调用对象缓存一次 DB 读。 */
function runLedgerOf(
  deps: ThinkRuntimeDeps,
): Pick<RunLedger<ThinkToolCall, RunToolCall>, "runOf" | "countToolCalls"> {
  const seen = new WeakMap<ThinkToolCall, RunBudgetView | null>();
  return {
    runOf: (call) => {
      if (seen.has(call)) return seen.get(call) ?? null;
      const db = deps.db();
      const bot = db.bots.getBySession(call.session);
      const run = bot === null ? null : db.runs.findByOperation(bot.botId, call.operationId);
      const view =
        run === null
          ? null
          : {
              runId: run.runId,
              toolCallCount: run.toolCallCount,
              contextStartTokens: run.contextStartTokens,
            };
      seen.set(call, view);
      return view;
    },
    countToolCalls: (runId, tool) => deps.db().runs.countToolCalls(runId, tool),
  };
}

/** 放行闸：`tool_search` / `read_skill` 不占预算、各自单独计次（上限 KV 现读，beforeTurn 登记），`thread_search` 两头都占（ADR-0242 §12）。 */
export function createThinkToolGate(deps: ThinkRuntimeDeps): ThinkToolGate {
  return new RunToolGate<ThinkToolCall, ToolCallNotes>({
    ledger: runLedgerOf(deps),
    budgetExempt: (tool) => deps.toolRegistry().contract(tool)?.facts.budgetExempt === true,
    quotas: [
      {
        tool: TOOL_SEARCH_NAME,
        defaultLimit: DEFAULT_TOOL_SEARCH_PER_RUN,
        exceeded: toolSearchLimitExceededResult,
      },
      {
        tool: READ_SKILL_TOOL,
        defaultLimit: DEFAULT_READ_SKILL_PER_RUN,
        exceeded: (limit) => readSkillError("skill_read_budget_exhausted", limit),
      },
      {
        tool: THREAD_SEARCH_TOOL,
        defaultLimit: RUN_THREAD_SEARCH_BUDGET,
        exceeded: () => THREAD_SEARCH_LIMIT_EXCEEDED_RESULT,
      },
    ],
    notes: () => ({ hlWeight: 0, errorCode: null }),
  });
}

/**
 * 执行过的 tool 调用落 `run_tool_calls`（tool / ok / error_code / duration_ms / hl_weight / 来源 URL），Run 计数同事务 +1；网页类 tool
 * 同时累计 `search_count`、打 `read_untrusted`；venue 读结果含 untrusted 包装也打。结构化失败（输出照常返回）也记 ok = 0。没有放行登记 =
 * 开始时的内存记录随驱逐丢了（`recovery: "rerun"` 重跑后到这里）：照样落盘计数，耗时 / 权重记 0。
 */
function ledgerHook(ctx: RunContext): ToolHook<ThinkToolCall, ThinkOutputCall> {
  return {
    name: "run-ledger",
    after: (call, outcome) => {
      const inFlight = ctx.gate.inFlight(call.toolCallId);
      const db = ctx.deps.db();
      const bot = db.bots.getBySession(call.session);
      const run = bot === null ? null : db.runs.findByOperation(bot.botId, call.operationId);
      const web = ctx.webCalls.get(call.toolCallId) ?? null;
      ctx.webCalls.delete(call.toolCallId);
      const venue = ctx.venueCalls.get(call.toolCallId) ?? null;
      ctx.venueCalls.delete(call.toolCallId);
      if (run === null) return;
      const reported = web?.errorCode ?? venue?.errorCode ?? inFlight?.notes.errorCode ?? null;
      const errorCode = outcome.ok ? reported : (reported ?? "internal");
      db.runs.appendToolCall(
        {
          runId: run.runId,
          tool: call.toolName,
          ok: errorCode === null,
          errorCode,
          durationMs: inFlight === undefined ? 0 : Date.now() - inFlight.startedAt,
          hlWeight: inFlight?.notes.hlWeight ?? 0,
          sourceUrls: web === null || web.sourceUrls.length === 0 ? null : web.sourceUrls,
        },
        {
          isSearch: web?.searched ?? false,
          taintSources: toolTaintSources({ web, reported: venue?.taintSources ?? [] }),
          countsTowardBudget: !ctx.budgetExempt(call.toolName),
        },
      );
      // 已加载集的 LRU 按最后一次调用（ADR-0294 §6）；不在已加载集里的 tool 不动。
      if (bot !== null) db.loadedTools.touch(bot.botId, call.toolName);
    },
  };
}

/**
 * 钩子按注册序：落盘钩子排在放行闸之前——它只有 after，排前面才能在闸注销放行登记之前读到开始时间与注记；before 只有放行闸的五个，
 * output 先截断再记出处（记的是模型看到的那份）。
 */
export function createThinkToolChain(ctx: RunContext): ThinkToolChain {
  return new ToolHookChain<ThinkToolCall, ThinkOutputCall>([
    ledgerHook(ctx),
    // 单 tool 输出 8K（ADR-0242 §6）：超出截断并明说，线程里落的也是截断后的（驱逐重跑同样经过这里）。
    { name: "output-limit", output: (_call, output) => truncateToolOutput(output) },
    {
      name: "provenance",
      output: (call, output) => {
        ctx.recordToolTexts(call.session, call.toolName, call.toolCallId, output);
        return output;
      },
    },
    ...ctx.gate.hooks<ThinkOutputCall>(),
  ]);
}
