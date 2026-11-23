import { z } from "zod";

import type {
  LoadedSkillVersion,
  ModelAccessMode,
  ModelOrigin,
  ModelSlot,
  RunEntry,
  RunFailureReason,
  RunSource,
  RunStatus,
  TaintSource,
} from "@sigla/agent-tooling";

/**
 * Routine 来源 Run 的结构化载荷（条件命中一项 / webhook 来件）：形状归产出方 routines（`RunHitSchema` / `RunDeliverySchema`），由 routines 在交给
 * 核心之前校验；核心只落库、透传、经线程 metadata 下发，不解读（ADR-0327 规则二）。消费方（组合根 / 两壳）用 routines 的解码器读它。
 */
export type RoutineRunPayload = Readonly<Record<string, unknown>>;

export const RoutineRunPayloadSchema = z.record(z.string(), z.unknown());

/** `runs.hits_json` 的载荷：带版本号的包装（内容的校验在 routines）。 */
export const RunHitsPayloadSchema = z.strictObject({
  v: z.literal(1),
  hits: z.array(RoutineRunPayloadSchema).min(1),
});

/** `runs.delivery_json` 的载荷：带版本号的包装（内容的校验在 routines）。 */
export const RunDeliveryPayloadSchema = z.strictObject({
  v: z.literal(1),
  delivery: RoutineRunPayloadSchema,
});

/** `run_tool_calls.source_urls_json` 的载荷：本次 tool 读过的网页来源（SIGLA-1645 污染溯源）。 */
export const ToolSourceUrlsPayloadSchema = z.strictObject({
  v: z.literal(1),
  urls: z.array(z.url({ protocol: /^https?$/ })),
});

export interface Run {
  readonly runId: string;
  readonly botId: string;
  readonly source: RunSource;
  /**
   * 所有者从哪个面发起这一轮（schema v81，ADR-0320 §8，SIG-80）：Telegram Channel 来文 = `telegram`，其余（App 聊天、Routine / webhook /
   * 后台命令）= `app`。策略闸对 `user` 来源读它，不上客户端 wire。
   */
  readonly entry: RunEntry;
  /** 仅 routine 来源；Routine 删除后置 null，Run 保留。 */
  readonly routineId: string | null;
  readonly status: RunStatus;
  readonly failureReason: RunFailureReason | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly modelSlot: ModelSlot;
  /** 这个 Run 走的接入方式（schema v21）：托管 Run 的 provider / 模型 id 不上客户端 wire（ADR-0239 §3）。 */
  readonly modelAccess: ModelAccessMode;
  /** 实际服务的候选（托管故障切换后改记接下调用的那个，SIGLA-1950）。 */
  readonly provider: string;
  readonly modelId: string;
  /** 这个 Run 的模型来源（schema v24，ADR-0241 §5）：调用过自定义端点即 `custom`，之后不再变回。不上客户端 wire。 */
  readonly modelOrigin: ModelOrigin;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 单次模型调用回报的最大输入 token（SIGLA-2006；`inputTokens` 是累计）。`run_finished` 埋点读它，不上客户端 wire。 */
  readonly maxCallInputTokens: number;
  /**
   * 首次模型调用时的有效上下文（真实 `prompt_tokens` 口径，anchor + 估算差值；单 Run 增量预算的起点，SIGLA-2010）；null = 还没调过模型。
   * 不上客户端 wire。
   */
  readonly contextStartTokens: number | null;
  /** 十进制字符串，展示时标「约」。 */
  readonly costEstimateUsd: string | null;
  /** 十进制字符串（美元）：本 Run 占订阅套餐的额度（schema v46，ADR-0287 §8）；null = 不在套餐上。 */
  readonly planAllowanceUsd: string | null;
  readonly toolCallCount: number;
  readonly searchCount: number;
  readonly readUntrusted: boolean;
  /**
   * Run 级持久污染位（ADR-0242 §10.3）：= `taintSources` 非空。写意图过闸读它，摘要隔离、Routine 视图、线程回读、画像写入后续也读它。
   * 不上客户端 wire。
   */
  readonly tainted: boolean;
  /**
   * 污染来源集合（schema v49，ADR-0292 §1）：本 Run 读过的外部内容出处 ∪ 模型输入上下文里的污染来源（含传递），只增不减。不含
   * `custom_endpoint`：端点来源仍是独立的 {@link customContext}（ADR-0242 §14 不传递），只在建审批时并进卡上的来源列表。
   * 确认卡据此列「本次读过：…」。不上客户端 wire（随审批的即时输出走）。
   */
  readonly taintSources: readonly TaintSource[];
  /**
   * 端点来源位（ADR-0242 §14，SIGLA-2025）：本 Run 跑在自定义端点上，或模型输入里有端点 Run 的回复 / 端点摘要。只增不减，不传递
   *（判据只看端点自己的产出）。写意图据此带 `custom_endpoint` 过闸；对话槽切离端点后，这类 Run 的助手正文不进摘要。缺失按端点来源算。
   */
  readonly customContext: boolean;
  /**
   * 已加载 skill 版本集合（schema v65，ADR-0307 §5.2）：本 Run 经 `read_skill`（点名 / Routine 预载随后续票）加载过的版本，按首次加载保序去重。
   * 是溯源记录，不参与下一 Run 的上下文注入；驱动 `lastLoadedAt` 与回复末尾的「Used skills」行。
   */
  readonly loadedSkills: readonly LoadedSkillVersion[];
  /** 条件命中（仅条件 Routine，形状归 routines）。 */
  readonly hits: readonly RoutineRunPayload[] | null;
  /** webhook Run 引用的那一封来件（schema v61，ADR-0305 §1，形状归 routines）；定时 / 命中 / 非 Routine 的 Run = null。 */
  readonly delivery: RoutineRunPayload | null;
  readonly firstMessageId: string | null;
  readonly lastMessageId: string | null;
  /** 对应的 harness operation；v1 存量行为 null。 */
  readonly operationId: string | null;
}

export interface RunToolCall {
  readonly runId: string;
  readonly seq: number;
  readonly tool: string;
  readonly ok: boolean;
  readonly errorCode: string | null;
  readonly durationMs: number;
  readonly hlWeight: number;
  readonly sourceUrls: readonly string[] | null;
}
