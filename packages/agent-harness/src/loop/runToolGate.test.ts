import { describe, expect, it } from "vitest";

import {
  CONTEXT_BUDGET_EXCEEDED_RESULT,
  RUN_TOOL_CALL_BUDGET,
  TOOL_BUDGET_EXCEEDED_RESULT,
  toolNotLoadedResult,
} from "../budget/runBudget";
import { ToolHookChain } from "../hooks/toolHookChain";
import type { RunBudgetView } from "./ports";
import { RunToolGate, type GateCall } from "./runToolGate";

const OP = "s\u0000op";

function setup(run: RunBudgetView | null, counts: Record<string, number> = {}) {
  const gate = new RunToolGate<GateCall, { errorCode: string | null }>({
    ledger: {
      runOf: () => run,
      countToolCalls: (_runId, tool) => counts[tool] ?? 0,
    },
    budgetExempt: (tool) => tool === "tool_search" || tool === "read_skill",
    quotas: [
      { tool: "tool_search", defaultLimit: 5, exceeded: (limit) => ({ error: "search", limit }) },
      { tool: "thread_search", defaultLimit: 4, exceeded: () => ({ error: "thread" }) },
    ],
    notes: () => ({ errorCode: null }),
    now: () => 1_000,
  });
  const chain = new ToolHookChain(gate.hooks());
  let id = 0;
  const call = (toolName: string): GateCall => ({
    toolName,
    toolCallId: `c${String((id += 1))}`,
    operationKey: OP,
  });
  return { gate, chain, call };
}

const RUN: RunBudgetView = { runId: "r1", toolCallCount: 0, contextStartTokens: null };

describe("RunToolGate（ADR-0294 §5 / §7、ADR-0242 §6）", () => {
  it("放行即登记（所属 Run、开始时间、注记），after 注销", () => {
    const { gate, chain, call } = setup(RUN);
    const c = call("web_search");
    expect(chain.before(c)).toEqual({ action: "run" });
    expect(gate.inFlight(c.toolCallId)).toEqual({
      operationKey: OP,
      tool: "web_search",
      runId: "r1",
      startedAt: 1_000,
      notes: { errorCode: null },
    });
    chain.after(c, { ok: true, output: null });
    expect(gate.inFlight(c.toolCallId)).toBeUndefined();
  });

  it("本 step 不可执行的延迟 tool → 先加载；不算预算拒绝", () => {
    const { gate, chain, call } = setup(RUN);
    gate.beginStep(OP, { callable: new Set(["web_search"]) });
    expect(chain.before(call("gmail__send"))).toEqual({
      action: "substitute",
      output: toolNotLoadedResult("gmail__send"),
    });
    expect(gate.wasBudgetRejected(OP)).toBe(false);
  });

  it("tool 预算：已落盘 + 已放行未落盘合计到上限即拒，operation 记预算拒绝", () => {
    const { gate, chain, call } = setup({ ...RUN, toolCallCount: RUN_TOOL_CALL_BUDGET - 2 });
    expect(chain.before(call("web_search")).action).toBe("run");
    expect(chain.before(call("web_search")).action).toBe("run");
    expect(chain.before(call("web_search"))).toEqual({
      action: "substitute",
      output: TOOL_BUDGET_EXCEEDED_RESULT,
    });
    expect(gate.endOperation(OP)).toEqual({ budgetRejected: true });
    expect(gate.endOperation(OP)).toEqual({ budgetRejected: false });
  });

  it("单独计次的 tool 不占预算：预算用尽仍可 tool_search，到自己的上限（step 覆盖缺省）才拒", () => {
    const { gate, chain, call } = setup(
      { ...RUN, toolCallCount: RUN_TOOL_CALL_BUDGET },
      { tool_search: 1 },
    );
    gate.beginStep(OP, { limits: { tool_search: 2 } });
    expect(chain.before(call("tool_search")).action).toBe("run");
    expect(chain.before(call("tool_search"))).toEqual({
      action: "substitute",
      output: { error: "search", limit: 2 },
    });
    expect(gate.wasBudgetRejected(OP)).toBe(false);
  });

  it("两头都占的（thread_search）：先过预算，再过自己的上限", () => {
    const { chain, call } = setup(RUN, { thread_search: 4 });
    expect(chain.before(call("thread_search"))).toEqual({
      action: "substitute",
      output: { error: "thread" },
    });
  });

  it("单 Run 增量预算：首调起点 + 已放行调用各按 8K 计，越线即拒", () => {
    const { gate, chain, call } = setup({ ...RUN, contextStartTokens: 10_000 });
    gate.beginStep(OP, { contextTokens: 10_000 + 48_000 - 8_000 });
    expect(chain.before(call("web_search")).action).toBe("run");
    expect(chain.before(call("web_search"))).toEqual({
      action: "substitute",
      output: CONTEXT_BUDGET_EXCEEDED_RESULT,
    });
    expect(gate.wasBudgetRejected(OP)).toBe(true);
  });

  it("没有 Run（首调前）：不按预算拦，登记 runId = null", () => {
    const { gate, chain, call } = setup(null);
    const c = call("web_search");
    expect(chain.before(c).action).toBe("run");
    expect(gate.inFlight(c.toolCallId)?.runId).toBeNull();
  });
});
