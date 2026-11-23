import { RUN_CONTEXT_INCREMENT_BUDGET, TOOL_OUTPUT_TOKEN_LIMIT } from "../budget/contextBudget";
import {
  CONTEXT_BUDGET_EXCEEDED_RESULT,
  RUN_TOOL_CALL_BUDGET,
  TOOL_BUDGET_EXCEEDED_RESULT,
  toolNotLoadedResult,
} from "../budget/runBudget";
import type { ToolCall, ToolHook, ToolHookDecision } from "../hooks/toolHookChain";
import type { RunLedger } from "./ports";

// Run 的 tool 放行闸（ADR-0294 §5 / §7、ADR-0242 §6、PRD「每 Run ≤ 12 次」）：注册成钩子链里的五个钩子，被拒的都不执行、不落盘。
//
// 1. `visibility`：本 step 不可执行的（可加载但没加载的延迟 tool）→ 先 `tool_search` 加载。原生延迟传输把定义随请求发出、provider 不拦，
//    `activeTools` 是各传输的并集也放得过，由这里拒。
// 2. `budget`：计入预算的 tool 每 Run 至多 {@link RUN_TOOL_CALL_BUDGET} 次；超出的模型拿到「用已有数据作答」。
// 3. `quota`：单独计次的 tool（`tool_search` / `read_skill` 不占预算，`thread_search` 两头都占）各自每 Run 的上限。
// 4. `context-budget`：本 Run 有效上下文比首调多出 {@link RUN_CONTEXT_INCREMENT_BUDGET} 起一律拒；同一步里已放行、还没落进上下文的
//    调用各按单 tool 上限算进去，并行调用不会一起放过。
// 5. `in-flight`：放行登记（开始时间、所属 Run、执行中写下的注记），after 时注销。
//
// 「已落盘的 + 已放行还没落盘的」一起算：同一步里多个调用时，先放行的还没走到 after。预算 / 增量拒过的 operation 记下，用尽步数又没作答时
// Run 记 `tool_budget_exceeded`。全部状态只在本实例内存：驱逐后下一次模型调用前重新登记。

/** 闸要的调用形状：`operationKey` 区分并行的 operation（同一 session 的不同轮次）。 */
export interface GateCall extends ToolCall {
  readonly operationKey: string;
}

/** 单独计次的 tool：每 Run 上限（缺省值；本 step 可覆盖）与超限时给模型的结果。 */
export interface ToolQuotaSpec {
  readonly tool: string;
  readonly defaultLimit: number;
  readonly exceeded: (limit: number) => unknown;
}

/** 一次模型调用前（每 step）登记的放行条件。 */
export interface StepGate {
  /** 本 step 允许执行的 tool；不给 = 不按加载状态拦。 */
  readonly callable?: ReadonlySet<string>;
  /** 单独计次 tool 的本 Run 上限（KV 现读），覆盖 {@link ToolQuotaSpec.defaultLimit}。 */
  readonly limits?: Readonly<Record<string, number>>;
  /** 这次模型调用的有效上下文（真实 token 口径）。 */
  readonly contextTokens?: number;
}

/** 放行登记：`notes` 是执行侧在调用途中写下的注记（错误码 / 计量），落盘钩子读。 */
export interface InFlightCall<N> {
  readonly operationKey: string;
  readonly tool: string;
  /** 放行时这次调用所属的 Run；没有 Run → null。 */
  readonly runId: string | null;
  readonly startedAt: number;
  readonly notes: N;
}

export interface RunToolGateDeps<C extends GateCall, N> {
  readonly ledger: Pick<RunLedger<C, unknown>, "runOf" | "countToolCalls">;
  /** 不占每 Run tool 预算、各自单独计次的 tool（事实表 `budgetExempt`）。 */
  readonly budgetExempt: (tool: string) => boolean;
  readonly quotas: readonly ToolQuotaSpec[];
  /** 放行登记的注记初值。 */
  readonly notes: () => N;
  readonly now?: () => number;
}

export class RunToolGate<C extends GateCall, N> {
  private readonly deps: RunToolGateDeps<C, N>;
  private readonly quotas: ReadonlyMap<string, ToolQuotaSpec>;
  private readonly steps = new Map<string, StepGate>();
  private readonly calls = new Map<string, InFlightCall<N>>();
  private readonly budgetRejected = new Set<string>();

  constructor(deps: RunToolGateDeps<C, N>) {
    this.deps = deps;
    this.quotas = new Map(deps.quotas.map((quota) => [quota.tool, quota]));
  }

  /** 一次模型调用前登记本 step 的放行条件（覆盖上一 step 的）。 */
  beginStep(operationKey: string, step: StepGate): void {
    this.steps.set(operationKey, step);
  }

  /** operation 收尾：清掉它的 step 条件，回它有没有被预算 / 增量拒过。 */
  endOperation(operationKey: string): { readonly budgetRejected: boolean } {
    this.steps.delete(operationKey);
    return { budgetRejected: this.budgetRejected.delete(operationKey) };
  }

  /** 收尾前看一眼（不清）：被预算拒过吗。 */
  wasBudgetRejected(operationKey: string): boolean {
    return this.budgetRejected.has(operationKey);
  }

  inFlight(toolCallId: string): InFlightCall<N> | undefined {
    return this.calls.get(toolCallId);
  }

  inFlightCalls(): Iterable<InFlightCall<N>> {
    return this.calls.values();
  }

  /** 注册进钩子链的五个钩子，按序。 */
  hooks<O extends ToolCall = C>(): readonly ToolHook<C, O>[] {
    return [
      { name: "visibility", before: (call) => this.visibility(call) },
      { name: "budget", before: (call) => this.budget(call) },
      { name: "quota", before: (call) => this.quota(call) },
      { name: "context-budget", before: (call) => this.contextBudget(call) },
      {
        name: "in-flight",
        before: (call) => this.register(call),
        after: (call) => {
          this.calls.delete(call.toolCallId);
        },
      },
    ];
  }

  private visibility(call: C): ToolHookDecision | undefined {
    const callable = this.steps.get(call.operationKey)?.callable;
    return callable !== undefined && !callable.has(call.toolName)
      ? { action: "substitute", output: toolNotLoadedResult(call.toolName) }
      : undefined;
  }

  private budget(call: C): ToolHookDecision | undefined {
    if (this.deps.budgetExempt(call.toolName)) return undefined;
    const run = this.deps.ledger.runOf(call);
    if (run === null) return undefined;
    return run.toolCallCount + this.pending(call) >= RUN_TOOL_CALL_BUDGET
      ? this.rejectForBudget(call, TOOL_BUDGET_EXCEEDED_RESULT)
      : undefined;
  }

  private quota(call: C): ToolHookDecision | undefined {
    const quota = this.quotas.get(call.toolName);
    if (quota === undefined) return undefined;
    const run = this.deps.ledger.runOf(call);
    // 计入预算的单独计次 tool 只在有 Run 时数（没有 Run 就没有预算可言）
    if (run === null && !this.deps.budgetExempt(call.toolName)) return undefined;
    const used = run === null ? 0 : this.deps.ledger.countToolCalls(run.runId, call.toolName);
    const limit = this.steps.get(call.operationKey)?.limits?.[call.toolName] ?? quota.defaultLimit;
    return used + this.pendingSame(call) >= limit
      ? { action: "substitute", output: quota.exceeded(limit) }
      : undefined;
  }

  private contextBudget(call: C): ToolHookDecision | undefined {
    const run = this.deps.ledger.runOf(call);
    const contextTokens = this.steps.get(call.operationKey)?.contextTokens;
    if (run?.contextStartTokens == null || contextTokens === undefined) return undefined;
    return contextTokens + this.pending(call) * TOOL_OUTPUT_TOKEN_LIMIT - run.contextStartTokens >=
      RUN_CONTEXT_INCREMENT_BUDGET
      ? this.rejectForBudget(call, CONTEXT_BUDGET_EXCEEDED_RESULT)
      : undefined;
  }

  private register(call: C): undefined {
    this.calls.set(call.toolCallId, {
      operationKey: call.operationKey,
      tool: call.toolName,
      runId: this.deps.ledger.runOf(call)?.runId ?? null,
      startedAt: (this.deps.now ?? Date.now)(),
      notes: this.deps.notes(),
    });
    return undefined;
  }

  /** 同一类里已放行还没落盘的：单独计次的数同名，其余合计进 tool 预算。 */
  private pending(call: C): number {
    return this.deps.budgetExempt(call.toolName)
      ? this.pendingSame(call)
      : [...this.calls.values()].filter(
          (other) =>
            other.operationKey === call.operationKey && !this.deps.budgetExempt(other.tool),
        ).length;
  }

  private pendingSame(call: C): number {
    return [...this.calls.values()].filter(
      (other) => other.operationKey === call.operationKey && other.tool === call.toolName,
    ).length;
  }

  private rejectForBudget(call: C, output: unknown): ToolHookDecision {
    this.budgetRejected.add(call.operationKey);
    return { action: "substitute", output };
  }
}
