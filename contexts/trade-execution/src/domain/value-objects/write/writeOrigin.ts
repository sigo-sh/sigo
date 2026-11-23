import { z } from "zod";

import {
  TaintSourcesSchema,
  type ModelOrigin,
  type RunEntry,
  type SkillInContext,
  type TaintSource,
} from "@sigla/agent-tooling";

// 写意图的来源（ADR-0320 §2 D3）：判别联合，`claims` 只放调用方（bot）申报的「收紧类事实」——它们只会让闸更严。放宽类（委托、档位与
// 额度、kill switch）一律由交易执行环境自己读。claims 是调用那一刻的快照：执行环境按 Run 落库，批准 / 执行时读回（不回调 bot）。

/** 在场 skill 一项（形状同 {@link SkillInContext}，线上校验用）。 */
export const SkillInContextSchema = z.strictObject({
  skillId: z.string().min(1),
  version: z.number().int().nonnegative(),
  trust: z.enum(["trusted", "untrusted"]),
  origin: z.enum([
    "owner_edit",
    "import",
    "bot_write",
    "copy_official",
    "restore",
    "cascade_revoke",
    "official",
  ]),
});

/** 一个 Run 的收紧类事实（user / routine 两种来源共有）。 */
export interface WriteRunClaims {
  /** 模型来源（ADR-0241 §5）；拿不到 = null（闸按自定义端点处理）。 */
  readonly modelOrigin: ModelOrigin | null;
  /** 发起它的模型上下文里的污染来源（ADR-0220 §4）。 */
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）。 */
  readonly skillsInContext: readonly SkillInContext[];
  /** 模型上下文里还有自定义端点 Run 的输出（ADR-0241 §5 跨 Run 规则）。 */
  readonly customEndpointContext: boolean;
  /** 本 Run 已落盘 + 同轮在途的 tool 名（执行端来源标注，ADR-0260 §2）。 */
  readonly toolCalls: readonly string[];
}

const WriteRunClaimsShape = {
  modelOrigin: z.enum(["preset", "custom"]).nullable(),
  taintSources: TaintSourcesSchema,
  skillsInContext: z.array(SkillInContextSchema).max(64),
  customEndpointContext: z.boolean(),
  toolCalls: z.array(z.string().max(256)).max(512),
} as const;

/** webhook 来件（ADR-0305 §6）：闸读信号三项、卡头读收到时刻与 Routine 名。 */
export interface WriteWebhookClaim {
  readonly delivery: {
    readonly deliveryId: string;
    readonly receivedAt: string;
    readonly signal: {
      readonly action?: "buy" | "sell" | "close" | undefined;
      readonly ticker?: string | undefined;
      readonly price?: string | undefined;
    };
  };
  readonly routineName: string | null;
}

const WriteWebhookClaimSchema = z.strictObject({
  delivery: z.strictObject({
    deliveryId: z.string().min(1),
    receivedAt: z.string().min(1),
    signal: z.strictObject({
      action: z.enum(["buy", "sell", "close"]).optional(),
      ticker: z.string().max(64).optional(),
      price: z.string().max(64).optional(),
    }),
  }),
  routineName: z.string().nullable(),
});

/** Routine 来源另报的事实。 */
export interface RoutineRunClaims extends WriteRunClaims {
  /** Routine 的 task 来源不可信（SIGLA-2027）。 */
  readonly taskUntrusted: boolean;
  /** webhook 来件唤起的 Run（ADR-0305 §6）；否则 null。 */
  readonly webhook: WriteWebhookClaim | null;
}

export type WriteOrigin =
  | {
      readonly type: "user";
      readonly entry: RunEntry;
      readonly botId: string;
      readonly runId: string | null;
      readonly toolCallId: string;
      readonly claims: WriteRunClaims;
    }
  | {
      readonly type: "routine";
      readonly botId: string;
      /** Routine 已删 = null（按「没开自动下单」，闸转人审）。 */
      readonly routineId: string | null;
      readonly runId: string;
      readonly toolCallId: string;
      readonly claims: RoutineRunClaims;
    }
  | {
      readonly type: "strategy_deployment";
      readonly deploymentId: string;
      readonly writeKey: string;
    };

const Id = z.string().min(1).max(128);

export const WriteOriginSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("user"),
    entry: z.enum(["app", "telegram"]),
    botId: Id,
    runId: Id.nullable(),
    toolCallId: Id,
    claims: z.strictObject(WriteRunClaimsShape),
  }),
  z.strictObject({
    type: z.literal("routine"),
    botId: Id,
    routineId: Id.nullable(),
    runId: Id,
    toolCallId: Id,
    claims: z.strictObject({
      ...WriteRunClaimsShape,
      taskUntrusted: z.boolean(),
      webhook: WriteWebhookClaimSchema.nullable(),
    }),
  }),
  z.strictObject({
    type: z.literal("strategy_deployment"),
    deploymentId: Id,
    writeKey: z.string().min(1).max(256),
  }),
]) satisfies z.ZodType<WriteOrigin>;

/** 落库的 Run 快照（按 runId 读回）：user / routine 两种来源统一成一份。 */
export interface StoredRunClaims {
  readonly entry: RunEntry;
  readonly claims: WriteRunClaims;
  /** Routine 来源才有。 */
  readonly routine: {
    readonly routineId: string | null;
    readonly taskUntrusted: boolean;
    readonly webhook: WriteWebhookClaim | null;
  } | null;
}

export const StoredRunClaimsSchema = z.strictObject({
  entry: z.enum(["app", "telegram"]),
  claims: z.strictObject(WriteRunClaimsShape),
  routine: z
    .strictObject({
      routineId: Id.nullable(),
      taskUntrusted: z.boolean(),
      webhook: WriteWebhookClaimSchema.nullable(),
    })
    .nullable(),
}) satisfies z.ZodType<StoredRunClaims>;

/** 一个 user / routine 来源的快照形状。 */
export function storedRunClaimsOf(
  origin: Exclude<WriteOrigin, { readonly type: "strategy_deployment" }>,
): StoredRunClaims {
  if (origin.type === "user") return { entry: origin.entry, claims: origin.claims, routine: null };
  const { taskUntrusted, webhook, ...claims } = origin.claims;
  return {
    entry: "app",
    claims,
    routine: { routineId: origin.routineId, taskUntrusted, webhook },
  };
}
