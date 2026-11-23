import type { ModelOrigin } from "@sigla/agent-tooling";

// 运行循环的依赖反转端口（ADR-0327 §1 / §7）：harness 声明，`apps/bot` 组合根实现（线程窗口与 Run 台账由核心落库，摘要模型由模型接入
// 解析，审批由持有能力建）。harness 不 import 核心与任何能力 context，所以线程、消息、记录的具体形状都是类型参数。

/** 线程窗口（核心实现）：读热尾、回读归档、把热尾前段搬进归档。压缩编排经它碰线程。 */
export interface ThreadWindow<TThread, TMessage> {
  /** 热尾当前路径，根 → 叶。 */
  hotPath(thread: TThread): Promise<readonly TMessage[]>;
  /** 归档里 `afterMessageId`（不含）之后的全部行，根 → 叶；null = 从归档的根起。 */
  archivedAfter(thread: TThread, afterMessageId: string | null): Promise<readonly TMessage[]>;
  /**
   * 搬到 `throughMessageId`（含）；`inTransaction` 与搬家同一个事务。`requireIdle` = 进事务前有 Run 在跑就不搬，回 `run_in_progress`；
   * 事务失败回 `move_failed`，其余是切点不合法的原因。
   */
  archive(
    thread: TThread,
    throughMessageId: string,
    options: { readonly requireIdle: boolean; readonly inTransaction: () => void },
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
}

/** 压缩用的摘要模型（模型接入解析凭证与路由）：一次请求 = 一次模型调用，花费在实现侧落账。 */
export interface SummaryModel<TRequest, TResult> {
  /** 此刻会接下摘要的槽来源（托管恒 `preset`）。 */
  slotOrigin(): ModelOrigin;
  summarize(
    threadId: string,
    request: TRequest,
    options?: { readonly abortSignal?: AbortSignal },
  ): Promise<TResult>;
}

/** 放行闸要看的 Run 预算字段。 */
export interface RunBudgetView {
  readonly runId: string;
  /** 已落盘、计入 tool 预算的调用数。 */
  readonly toolCallCount: number;
  /** Run 首调时的有效上下文（单 Run 增量预算的起点）；首调前 null。 */
  readonly contextStartTokens: number | null;
}

/** Run 台账（核心实现）：放行闸读预算，执行后的落盘钩子写调用记录（含污染上报与预算扣减）。 */
export interface RunLedger<TCall, TRecord> {
  /** 这次调用所属 operation 的 Run；还没建行 → null。 */
  runOf(call: TCall): RunBudgetView | null;
  /** 该 Run 已落盘的某 tool 调用次数。 */
  countToolCalls(runId: string, tool: string): number;
  /** 一次执行过的调用落盘：调用记录、污染来源并入 Run、计数（计入预算的 +1）同一事务。 */
  recordToolCall(runId: string, record: TRecord): void;
}
