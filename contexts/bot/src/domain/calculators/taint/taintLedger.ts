import {
  mergeTaintSources,
  taintRef,
  UNATTRIBUTED_TAINT_SOURCE,
  webDomainOf,
  type TaintSource,
} from "@sigla/agent-tooling";

import type { CompactionRecord } from "../../entities/compaction";
import { customEndpointTaintSource } from "../../value-objects/taintSource";
import { compactionTaintSources } from "../compaction/compactionPlan";
import { contextTaintSources } from "./contextTaint";

// 污染账本（ADR-0327 §6，ADR-0292 / ADR-0220）：一个 Run 的污染来源怎么从 tool 事件、模型上下文、Routine 视图、摘要与归档累计出来。
// 全是纯函数——Think 适配器（`ThinkAgentRuntime`）只负责收集事件与读库，判定都在这里；集合非空即污染（`taintsContext` 另判端点来源）。

/** 一次 tool 调用结果带来的污染事实（`afterToolCall` 收口时交给账本）。 */
export interface ToolTaintEvent {
  /** 网页类 tool 读进来的内容：只有 untrusted 包装进了模型上下文才算（缓存未命中 / 失败 / 无结果不记）。 */
  readonly web?: {
    readonly untrusted: boolean;
    readonly sourceUrls: readonly string[];
  } | null;
  /**
   * 执行方报来的来源：事实表声明「调用即污染」的执行端 tool（`taintSource: { kind }`，云电脑 / 桌面）那一条、connector / venue 读结果里
   * 的第三方内容、云电脑连接代理期间读到的。
   */
  readonly reported?: readonly TaintSource[];
}

/** 网页类 tool 读进来的出处（ADR-0292 §1 `web`）：按来源域名去重；没有可认的 URL 时记一条无域名的网页来源。 */
export function webTaintSources(sourceUrls: readonly string[]): TaintSource[] {
  const domains = sourceUrls.flatMap((url) => {
    const domain = webDomainOf(url);
    return domain === null ? [] : [domain];
  });
  return domains.length === 0
    ? [{ kind: "web", ref: "" }]
    : mergeTaintSources(domains.map((domain) => ({ kind: "web", ref: taintRef(domain) })));
}

/** 一次 tool 调用并入 Run 的来源。 */
export function toolTaintSources(event: ToolTaintEvent): TaintSource[] {
  return mergeTaintSources(
    event.web?.untrusted === true ? webTaintSources(event.web.sourceUrls) : [],
    event.reported ?? [],
  );
}

/** 一串 tool 事件累计出的来源（按首次出现保序去重，同 Run 落盘的合并口径）。 */
export function foldToolTaint(events: readonly ToolTaintEvent[]): TaintSource[] {
  return mergeTaintSources(...events.map(toolTaintSources));
}

/** 模型这次调用看得到的上下文：前置的摘要（或归档状态）+ 热尾消息 + 产出这些消息的 Run 的来源。 */
export interface ModelContextTaint {
  readonly summary: Pick<CompactionRecord, "summary" | "taintSources" | "approvalLedger"> | null;
  /** 归档状态接住的来源（只做了存储搬家、没有压缩记录时才看它）。 */
  readonly archived: readonly TaintSource[];
  readonly messages: readonly { readonly id: string }[];
  readonly sourcesByOutputMessageId: ReadonlyMap<string, readonly TaintSource[]>;
}

/**
 * 前置进模型输入的摘要算不算污染（ADR-0242 §10.1）：有压缩记录看记录（继承被压缩内容与上一版的污染、正文扫 untrusted 包装）；没有记录
 * 但归档过（只做了存储搬家）由归档状态接住搬走的行。
 */
export function summaryContextTaintSources(
  summary: ModelContextTaint["summary"],
  archived: readonly TaintSource[],
): readonly TaintSource[] {
  return summary === null ? archived : compactionTaintSources(summary);
}

/** 模型上下文整体的来源：摘要 / 归档 ∪ 热尾（含传递：污染 Run 的产出消息还在上下文里）。 */
export function modelContextTaintSources(context: ModelContextTaint): TaintSource[] {
  return mergeTaintSources(
    summaryContextTaintSources(context.summary, context.archived),
    contextTaintSources(context.messages, context.sourcesByOutputMessageId),
  );
}

/**
 * 每次模型调用前并入 Run 的来源（ADR-0220 §4、ADR-0242 §10）：点名的不可信 skill（Routine 来源不看）、Routine 窄视图自己的判定、
 * 聊天上下文（Routine 隔离开着时不计）。已污染的 Run 照样并：后读进来的出处也要上卡。
 */
export function turnTaintSources(input: {
  readonly mentioned: readonly TaintSource[];
  readonly routineView: readonly TaintSource[];
  /** null = Routine 隔离开着，聊天上下文不计入这个 Run。 */
  readonly chatContext: ModelContextTaint | null;
}): TaintSource[] {
  return mergeTaintSources(
    input.mentioned,
    input.routineView,
    input.chatContext === null ? [] : modelContextTaintSources(input.chatContext),
  );
}

/**
 * Routine task 的来源（SIGLA-2027，ADR-0292 §1）：可信 → 空；不可信 → 提它的确认卡 / 来源 Run 现在的来源；都追不到（Routine 已删、来源
 * Run 过了保留期、只因端点被判不可信）→ 兜底项。`null` = Routine 已删（按不可信算）。
 */
export function routineTaskTaintSources(
  task: "trusted" | { readonly sourceRunTaints: readonly (readonly TaintSource[])[] } | null,
): TaintSource[] {
  if (task === "trusted") return [];
  return mergeTaintSources(...(task?.sourceRunTaints ?? []), [UNATTRIBUTED_TAINT_SOURCE]);
}

/** Routine 窄视图（ADR-0242 §11）开局的来源。 */
export interface RoutineViewTaint {
  readonly task: readonly TaintSource[];
  /** webhook 来件（ADR-0305 §5）：只有其余内容非空才开局污染。 */
  readonly delivery: TaintSource | null;
  /** 前置的摘要 / 台账正文里还有 untrusted 包装。 */
  readonly summaryWrapped: boolean;
  /** 同 Routine 最近几次照带进视图的产出：各自 Run 的来源 + 正文里有 untrusted 包装。 */
  readonly outputs: readonly {
    readonly sources: readonly TaintSource[];
    readonly wrapped: boolean;
  }[];
  readonly contextWrapped: boolean;
  /** 视图里本 Run 自己的热尾行。 */
  readonly own: Pick<ModelContextTaint, "messages" | "sourcesByOutputMessageId">;
}

export function routineViewTaintSources(view: RoutineViewTaint): TaintSource[] {
  const wrapped = (flag: boolean) => (flag ? [UNATTRIBUTED_TAINT_SOURCE] : []);
  return mergeTaintSources(
    view.task,
    view.delivery === null ? [] : [view.delivery],
    wrapped(view.summaryWrapped),
    ...view.outputs.flatMap((output) => [output.sources, wrapped(output.wrapped)]),
    wrapped(view.contextWrapped),
    contextTaintSources(view.own.messages, view.own.sourcesByOutputMessageId),
  );
}

/**
 * 写意图带进审批的来源（ADR-0292 §1）：Run 的持久来源集合；Run 带端点来源位时并一条 `custom_endpoint`（只上卡，判定仍走端点位）。找不到
 * Run 时调用方退回 {@link modelContextTaintSources}（按模型会看到的上下文判）。
 */
export function writeIntentTaintSources(run: {
  readonly taintSources: readonly TaintSource[];
  /** 端点来源位开着时的 provider（不是 custom 模型时为 ""）；null = 没有端点来源位。 */
  readonly customEndpointProvider: string | null;
}): readonly TaintSource[] {
  return run.customEndpointProvider === null
    ? run.taintSources
    : mergeTaintSources(run.taintSources, [customEndpointTaintSource(run.customEndpointProvider)]);
}

/** 自加 MCP 加载即污染（ADR-0293 §5）：已加载集里所有者自加 server 的 tool 定义在上下文里。 */
export function loadedMcpTaintSources(
  loaded: readonly { readonly name: string; readonly ownerServerId: string | null }[],
): TaintSource[] {
  return loaded.flatMap((tool): TaintSource[] =>
    tool.ownerServerId === null
      ? []
      : [{ kind: "mcp", connector: tool.ownerServerId, ref: tool.name }],
  );
}

/** 一段搬进冷归档的行的来源（ADR-0292 §1）：污染 Run 的产出 → 它的来源；还有 untrusted 包装却追不到出处 → 兜底项。 */
export function archivedSpanTaintSources(
  outputSources: Iterable<readonly TaintSource[]>,
  hasUntrustedContent: () => boolean,
): TaintSource[] {
  const transitive = mergeTaintSources(...outputSources);
  if (transitive.length > 0) return transitive;
  return hasUntrustedContent() ? [UNATTRIBUTED_TAINT_SOURCE] : [];
}
