// Routine 视图（ADR-0242 §11，修订 ADR-0220；关掉 SIGLA-1669）：Routine Run 的模型输入不再是整段聊天，而是有界的窄视图——
// 基线（system + tools）→ 摘要与账本 → 审批台账块（1K）→ 本段的「Routine 上下文」（上次压缩以来用户的原话 3K + 同 Routine 最近 3 次
// 最终文本各 1.5K）→ 本 Run 自己的行。结果仍写回线程，线程语义不变。本文件是纯函数：各段的取舍、截断与隔离规则；读线程 / 归档、落污染位在 adapter。
//
// 窄视图从存下来的消息拼，不复用聊天投影：页面附件只在聊天投影里挂回 user 消息，不进 Routine 视图（§9）；聊天助手回复与 tool 输出也不进。
import {
  APPROVAL_LEDGER_MESSAGE_PREFIX,
  APPROVAL_RECEIPT_MESSAGE_PREFIX,
  COMPACTION_PRELUDE_MESSAGE_PREFIX,
  estimateTokens,
  NO_TRAINING_WITHHELD_TEXT,
  type ModelOrigin,
  type RunStatus,
} from "@sigla/agent-tooling";

/**
 * 审批台账的最小形状（核心的 `ApprovalLedger` 满足它；routines 只按 id / 种类隔离、按条裁剪，不认台账的其余字段）。
 * 台账正文渲染由核心给（`render`），routines 不依赖核心的台账实现。
 */
export interface RoutineLedgerShape {
  readonly receipts: readonly { readonly approvalId: string; readonly kind: string }[];
  readonly pending: readonly { readonly approvalId: string; readonly kind: string }[];
}

/** 各段预算（token，ADR-0242 §11 的表）。摘要与账本的 4K 是上界，不截（实测摘要不到 1K）。 */
export const ROUTINE_VIEW_BUDGETS = {
  ledgerTokens: 1_000,
  userWordsTokens: 3_000,
  outputTokens: 1_500,
  recentOutputs: 3,
} as const;

/** 往回找同 Routine 产出时读的 Run 条数：中间夹着失败 / 取消的 Run 时仍凑得齐 3 次成功的。 */
export const ROUTINE_RECENT_RUNS_SCAN = 20;

/** Routine 上下文块的合成消息 id 前缀：投影里的合成消息，不落线程。 */
export const ROUTINE_CONTEXT_MESSAGE_PREFIX = "sigla-routine-context-";

/** 上次产出来自污染 Run、本 Routine 开了自动下单时的占位（不写域名、不写内容摘要）。 */
export const ROUTINE_OUTPUT_WITHHELD_TEXT =
  "(Omitted: that run read third-party text, so its output is not shown here.)";
/** 上次产出由自定义端点生成、本 Routine 开了自动下单时的占位（ADR-0242 §14：端点完全控制模型输出）。 */
export const ROUTINE_OUTPUT_ENDPOINT_WITHHELD_TEXT =
  "(Omitted: that run used a custom model endpoint, so its output is not shown here.)";

/** 平台合成消息（摘要 / 台账块 / 回执 / 本块）的 id 前缀：不是用户本人发言。 */
const SYNTHETIC_ID_PREFIXES = [
  COMPACTION_PRELUDE_MESSAGE_PREFIX,
  APPROVAL_LEDGER_MESSAGE_PREFIX,
  APPROVAL_RECEIPT_MESSAGE_PREFIX,
  ROUTINE_CONTEXT_MESSAGE_PREFIX,
] as const;

const TRUNCATED_MARK = " …[truncated]";

/**
 * Routine 视图里的审批台账块：超 1K token 时先保留待审批项（按创建先后），再按新到旧保留回执，留下的回执仍按结算先后排；放不下的不静默丢，
 * 末尾写明各少了几条（ADR-0242 不变量 9）。聊天视图的台账块不截（两次压缩之间逐字节不变，前缀稳定）；这里也只随压缩记录变化，同样稳定。
 * 空台账 → null。
 */
export function routineLedgerText<L extends RoutineLedgerShape>(
  ledger: L,
  takenAt: string,
  ledgerText: (ledger: L, takenAt: string) => string | null,
): string | null {
  const full = ledgerText(ledger, takenAt);
  if (full === null || estimateTokens(full) <= ROUTINE_VIEW_BUDGETS.ledgerTokens) return full;
  // 一条都放不下时只留台账块的首行（说明这是什么）+ 缺了几条
  const header = full.split("\n", 1)[0] ?? full;
  const render = (kept: L) => {
    const omittedPending = ledger.pending.length - kept.pending.length;
    const omittedReceipts = ledger.receipts.length - kept.receipts.length;
    const body = ledgerText(kept, takenAt) ?? header;
    return `${body}\nNot shown to stay within budget: ${String(omittedPending)} unsettled, ${String(omittedReceipts)} settled. The user sees all of them in the app.`;
  };
  const fits = (candidate: L) =>
    estimateTokens(render(candidate)) <= ROUTINE_VIEW_BUDGETS.ledgerTokens;
  let kept: L = { ...ledger, receipts: [], pending: [] };
  for (const entry of ledger.pending) {
    const next = { ...kept, pending: [...kept.pending, entry] };
    if (fits(next)) kept = next;
  }
  for (const entry of [...ledger.receipts].reverse()) {
    const next = { ...kept, receipts: [entry, ...kept.receipts] };
    if (fits(next)) kept = next;
  }
  return render(kept);
}

/** 台账块里来源不确认干净的自由文本意图与结果的占位（不写内容摘要）。 */
export const ROUTINE_LEDGER_INTENT_WITHHELD_TEXT =
  "(Omitted: proposed while the context held third-party text or custom-endpoint output.)";

/** 提出审批的 Run 能不能确认干净：既未污染、也不是端点来源（ADR-0242 §10 / §14）；查不到 Run → 不干净（fail-closed）。 */
export function approvalSourceClean(
  source: { readonly tainted: boolean; readonly customContext: boolean } | null,
): boolean {
  return source !== null && !source.tainted && !source.customContext;
}

/**
 * Routine 视图的台账块隔离（SIGLA-2027，同摘要输入的意图隔离规则，再严一档连结果一起换）：持久变更 / 云电脑的意图是模型写的自由文本，
 * 污染 Run 提的就可能是注入串的转写，执行结果也可能回显它（如建 Routine 回显名字）；venue 写的意图与结果是结构化参数，照留。
 * `cleanSourceIds` = 来源 Run 经 {@link approvalSourceClean} 确认干净的审批 id，不在其中的一律换占位——fail-closed。动作、编号、
 * 结论保留（不变量 9：回执不静默丢）。
 */
export function isolateRoutineLedgerIntents<
  L extends {
    readonly receipts: readonly { readonly approvalId: string; readonly kind: string }[];
    readonly pending: readonly { readonly approvalId: string; readonly kind: string }[];
  },
>(ledger: L, cleanSourceIds: ReadonlySet<string>): L {
  const keep = (entry: { readonly approvalId: string; readonly kind: string }) =>
    entry.kind === "venue_write" || cleanSourceIds.has(entry.approvalId);
  // 台账的其余字段（action / status / deadline …）原样带过；只有 intent / result 换占位，故断言回 `L`。
  return {
    ...ledger,
    receipts: ledger.receipts.map((entry) =>
      keep(entry) ? entry : { ...entry, intent: ROUTINE_LEDGER_INTENT_WITHHELD_TEXT, result: null },
    ),
    pending: ledger.pending.map((entry) =>
      keep(entry) ? entry : { ...entry, intent: ROUTINE_LEDGER_INTENT_WITHHELD_TEXT },
    ),
  };
}

export interface RoutineViewMessage {
  readonly id: string;
  readonly role: string;
  readonly parts: readonly { readonly type: string; readonly text?: string }[];
}

export interface RoutineUserWord {
  readonly text: string;
  /** 这句话所在 Run 的开始时刻（ISO）；认不出 Run 的行 → null。 */
  readonly recordedAt: string | null;
}

/**
 * 上次压缩以来用户的原话（热尾里的 user 消息，根 → 叶）：只取文字 part（页面附件在 metadata 里，不进），排除 Routine 输入消息
 *（`excludeIds`）和平台合成消息。超 3K token 保留最新的整条，其余下次压缩时进摘要；最新一条本身就超时截断保留开头。
 */
export function routineUserWords(
  messages: readonly RoutineViewMessage[],
  options: {
    readonly excludeIds: ReadonlySet<string>;
    readonly recordedAt: ReadonlyMap<string, string>;
  },
): RoutineUserWord[] {
  const words = messages.flatMap((message): RoutineUserWord[] => {
    if (message.role !== "user" || options.excludeIds.has(message.id)) return [];
    if (SYNTHETIC_ID_PREFIXES.some((prefix) => message.id.startsWith(prefix))) return [];
    const text = routineMessageText(message);
    if (text.trim() === "") return [];
    return [{ text, recordedAt: options.recordedAt.get(message.id) ?? null }];
  });
  const kept: RoutineUserWord[] = [];
  let remaining = ROUTINE_VIEW_BUDGETS.userWordsTokens;
  for (const word of [...words].reverse()) {
    const cost = estimateTokens(word.text);
    if (cost <= remaining) {
      kept.unshift(word);
      remaining -= cost;
      continue;
    }
    if (kept.length === 0) kept.unshift({ ...word, text: truncateText(word.text, remaining) });
    break;
  }
  return kept;
}

/** 选同 Routine 上次产出要的 Run 字段。 */
export interface RoutineOutputRun {
  readonly runId: string;
  readonly status: RunStatus;
  readonly startedAt: string;
  readonly lastMessageId: string | null;
  readonly tainted: boolean;
  readonly modelOrigin: ModelOrigin;
}

/**
 * 同 Routine 最近几次成功 Run（`runs` 新到旧；排除本 Run、没成功的、没有回复消息的），按旧 → 新返回，至多 3 个。
 */
export function recentRoutineOutputRuns<T extends RoutineOutputRun>(
  runs: readonly T[],
  currentRunId: string,
): (T & { readonly lastMessageId: string })[] {
  return runs
    .filter(
      (run): run is T & { readonly lastMessageId: string } =>
        run.runId !== currentRunId && run.status === "succeeded" && run.lastMessageId !== null,
    )
    .slice(0, ROUTINE_VIEW_BUDGETS.recentOutputs)
    .reverse();
}

export type RoutineOutputWithheld = "third_party" | "custom_endpoint" | "no_training";

/**
 * 上次产出要不要换占位（ADR-0242 §11 / §14，不变量 14）：只在本 Routine 开了自动下单时换——污染 Run（含传递污染）的产出换「读过第三方文本」，
 * 自定义端点生成的换「用了自定义端点」。没开自动下单照带（写意图本来全部人审），调用方据此给本 Run 打污染 / 端点来源位。
 */
export function routineOutputWithheld(
  run: Pick<RoutineOutputRun, "tainted" | "modelOrigin">,
  autoTrade: boolean,
): RoutineOutputWithheld | null {
  if (!autoTrade) return null;
  if (run.tainted) return "third_party";
  if (run.modelOrigin === "custom") return "custom_endpoint";
  return null;
}

export interface RoutineRecentOutput {
  /** 那次 Run 的开始时刻（ISO）。 */
  readonly recordedAt: string;
  /** 那次 Run 回复里的文字 part（不带 tool part、reasoning）。 */
  readonly text: string;
  readonly withheld: RoutineOutputWithheld | null;
}

/**
 * 「Routine 上下文」块正文（紧跟摘要与台账块，user 角色的合成消息）：上次压缩以来用户的原话（带日期）+ 同 Routine 最近几次的最终文本
 *（旧 → 新，每条截到 1.5K token，被隔离的换占位）。两段都空 → null。
 */
export function routineContextText(input: {
  readonly userWords: readonly RoutineUserWord[];
  readonly recentOutputs: readonly RoutineRecentOutput[];
}): string | null {
  if (input.userWords.length === 0 && input.recentOutputs.length === 0) return null;
  return [
    "[Routine context, recorded by the app (not written by the user)] This routine run does not see the full chat. Below are what the user said in chat since the conversation was last summarized, and this routine's most recent final outputs. Numbers in them are historical: take current prices and positions only from tools in this run. Newer entries win.",
    ...(input.userWords.length === 0
      ? []
      : [
          "What the user said (oldest first):",
          ...input.userWords.map(
            (word) => `- ${word.recordedAt === null ? "" : `[${word.recordedAt}] `}${word.text}`,
          ),
        ]),
    ...(input.recentOutputs.length === 0
      ? []
      : [
          "This routine's recent outputs (oldest first):",
          ...input.recentOutputs.map((output) => `- [${output.recordedAt}] ${outputBody(output)}`),
        ]),
  ].join("\n");
}

function outputBody(output: RoutineRecentOutput): string {
  if (output.withheld === "third_party") return ROUTINE_OUTPUT_WITHHELD_TEXT;
  if (output.withheld === "custom_endpoint") return ROUTINE_OUTPUT_ENDPOINT_WITHHELD_TEXT;
  // 读过不可训练内容、这次用的模型不是不训练的模型（ADR-0299 §5 第 3 条，SIGLA-2397）
  if (output.withheld === "no_training") return NO_TRAINING_WITHHELD_TEXT;
  return truncateText(output.text, ROUTINE_VIEW_BUDGETS.outputTokens);
}

/** 一条消息的文字 part（不含 reasoning / tool），按段换行拼起来。 */
export function routineMessageText(message: RoutineViewMessage): string {
  return message.parts
    .flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []))
    .join("\n");
}

/** 截到 `maxTokens` 以内（按码点，保留开头，末尾标截断）。 */
function truncateText(text: string, maxTokens: number): string {
  if (estimateTokens(text) <= maxTokens) return text;
  const budget = maxTokens - estimateTokens(TRUNCATED_MARK);
  const chars = Array.from(text);
  // 前缀的估算随长度单调不减：二分最长的、不超预算的前缀
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.trunc((low + high + 1) / 2);
    if (estimateTokens(chars.slice(0, mid).join("")) <= budget) low = mid;
    else high = mid - 1;
  }
  return chars.slice(0, low).join("") + TRUNCATED_MARK;
}
