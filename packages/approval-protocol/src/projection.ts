import { z } from "zod";

import { approvalDeciderSchema, type ApprovalDecider } from "./settlement";
import { approvalStatusSchema, type ApprovalStatus } from "./status";

/** 审批归谁结算：客户端按它选 API 基址（ADR-0320 §5）。 */
export const APPROVAL_AUTHORITIES = ["bot", "execution"] as const;
export type ApprovalAuthority = (typeof APPROVAL_AUTHORITIES)[number];

export interface ApprovalRef {
  readonly authority: ApprovalAuthority;
  readonly id: string;
}
export const approvalRefSchema = z.strictObject({
  authority: z.enum(APPROVAL_AUTHORITIES),
  id: z.string().min(1),
});

/**
 * 客户端卡片与持有方投影共用的线上形状（ADR-0321 §2）。`K` / `R` 是持有方的种类与理由码；意图 / 预览 / 结果的形状归持有方按种类发布，
 * 这里不解。`version` 每次迁移加一，配合 {@link APPROVAL_STATUS_RANK} 丢弃乱序的旧投影。
 */
export interface ApprovalProjection<K extends string = string, R extends string = string> {
  readonly ref: ApprovalRef;
  readonly kind: K;
  readonly action: string;
  readonly intent: unknown;
  readonly preview: unknown;
  readonly reasonCodes: readonly R[];
  /** 过期时刻（ISO）。 */
  readonly deadline: string;
  readonly status: ApprovalStatus;
  readonly decidedBy: ApprovalDecider | null;
  /** executed / failed 的执行结果；其余为 null。 */
  readonly result: unknown;
  readonly version: number;
}

/** 按持有方的种类 / 理由码 schema 实例化投影 schema。 */
export function approvalProjectionSchema<K extends string, R extends string>(schemas: {
  readonly kind: z.ZodType<K>;
  readonly reasonCode: z.ZodType<R>;
}): z.ZodType<ApprovalProjection<K, R>> {
  return z.strictObject({
    ref: approvalRefSchema,
    kind: schemas.kind,
    action: z.string(),
    intent: z.unknown(),
    preview: z.unknown(),
    reasonCodes: z.array(schemas.reasonCode).readonly(),
    deadline: z.iso.datetime(),
    status: approvalStatusSchema,
    decidedBy: approvalDeciderSchema.nullable(),
    result: z.unknown(),
    version: z.number().int().nonnegative(),
  });
}

/** Queue 事件：一张审批变了（ADR-0321 §2）。消费方按 `ownerId` 路由、按 `version` 去重。 */
export interface ApprovalChangedEvent {
  readonly ownerId: string;
  readonly ref: ApprovalRef;
  readonly status: ApprovalStatus;
  readonly version: number;
  readonly decidedBy: ApprovalDecider | null;
  readonly result?: unknown;
}
export const approvalChangedEventSchema = z.strictObject({
  ownerId: z.string().min(1),
  ref: approvalRefSchema,
  status: approvalStatusSchema,
  version: z.number().int().nonnegative(),
  decidedBy: approvalDeciderSchema.nullable(),
  result: z.unknown().optional(),
});
