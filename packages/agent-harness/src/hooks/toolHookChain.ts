// tool 钩子链（ADR-0327 §6）：一次 tool 调用的前后钩子按注册序串起来，链本身不认识任何具体能力。
//
// - **before**（放行前）：可见性复核、配额、预算……任一钩子回 `substitute` 即短路——后面的 before 不跑、tool 不执行，模型拿到替代输出；
//   被短路的调用也不跑 after（没执行，不落盘、不计数）。
// - **output**（执行出结果、回给模型前）：输出校验 / 截断 / 包装，按注册序串联，前一个的结果喂给后一个。
// - **after**（执行结束，成败都跑）：污染上报、落盘、预算扣减。一个钩子抛错不挡后面的钩子（污染上报不能被别的钩子吞掉），全部跑完再抛
//   第一个错误。
//
// before / output / after 是三个独立入口（Think 等运行循环在不同时刻回调它们）；`invoke` 把三段按顺序串成一次调用，执行抛错时 after 照样跑。

/** 链认得的最小调用形状：按 `toolCallId` 关联同一次调用的前后两段。 */
export interface ToolCall {
  readonly toolName: string;
  readonly toolCallId: string;
}

/** before 的结论：`run` 放行（交给下一个钩子 / 执行），`substitute` 短路并把 `output` 交给模型。 */
export type ToolHookDecision =
  { readonly action: "run" } | { readonly action: "substitute"; readonly output: unknown };

/** 执行结束的结果：`ok` = 执行没抛错（结构化失败也算 ok，判错归落盘钩子）。 */
export type ToolCallOutcome =
  { readonly ok: true; readonly output: unknown } | { readonly ok: false; readonly error: unknown };

export interface ToolHook<C extends ToolCall, O extends ToolCall = C> {
  /** 留痕与报错用的名字。 */
  readonly name: string;
  /** 放行前；回 `undefined` 等同 `run`。 */
  readonly before?: (call: C) => ToolHookDecision | undefined;
  /** 执行出结果、回给模型前：换掉输出（截断 / 包装）。 */
  readonly output?: (call: O, output: unknown) => unknown;
  /** 执行结束（成败都跑；被 before 短路的不跑）。 */
  readonly after?: (call: C, outcome: ToolCallOutcome) => void;
}

const RUN: ToolHookDecision = { action: "run" };

/**
 * `C` 是 before / after 拿到的调用（运行循环在放行与收尾时知道的全部），`O` 是 output 拿到的调用（执行入口只知道的那部分）。
 */
export class ToolHookChain<C extends ToolCall, O extends ToolCall = C> {
  private readonly hooks: readonly ToolHook<C, O>[];
  /** 被 before 短路的调用：after 据此跳过。 */
  private readonly substituted = new Set<string>();

  constructor(hooks: readonly ToolHook<C, O>[]) {
    const names = hooks.map((hook) => hook.name);
    const duplicate = names.find((name, index) => names.indexOf(name) !== index);
    if (duplicate !== undefined) throw new Error(`tool hook "${duplicate}" registered twice`);
    this.hooks = hooks;
  }

  /** 已注册的钩子名（按序）。 */
  get names(): readonly string[] {
    return this.hooks.map((hook) => hook.name);
  }

  before(call: C): ToolHookDecision {
    for (const hook of this.hooks) {
      const decision = hook.before?.(call);
      if (decision !== undefined && decision.action === "substitute") {
        this.substituted.add(call.toolCallId);
        return decision;
      }
    }
    return RUN;
  }

  output(call: O, output: unknown): unknown {
    let current = output;
    for (const hook of this.hooks) {
      if (hook.output !== undefined) current = hook.output(call, current);
    }
    return current;
  }

  after(call: C, outcome: ToolCallOutcome): void {
    if (this.substituted.delete(call.toolCallId)) return;
    let first: { readonly error: unknown } | null = null;
    for (const hook of this.hooks) {
      try {
        hook.after?.(call, outcome);
      } catch (error) {
        first ??= { error };
      }
    }
    if (first !== null) throw first.error;
  }

  /**
   * 一次完整调用：before → 执行 → output → after。被短路回替代输出（不执行、不跑 after）；执行抛错时 after 以失败结果照跑，再把原错误抛出。
   */
  async invoke(call: C & O, execute: () => Promise<unknown>): Promise<unknown> {
    const decision = this.before(call);
    if (decision.action === "substitute") {
      this.substituted.delete(call.toolCallId);
      return decision.output;
    }
    let output: unknown;
    try {
      output = this.output(call, await execute());
    } catch (error) {
      this.after(call, { ok: false, error });
      throw error;
    }
    this.after(call, { ok: true, output });
    return output;
  }
}
