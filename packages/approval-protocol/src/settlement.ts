import { z } from "zod";

/** 人审的结算端：会话签发端（不信客户端自报），或 Telegram 里的批准按钮（ADR-0306 §7）。 */
export const SETTLEMENT_SURFACES = ["mobile", "web", "desktop", "telegram"] as const;
export type SettlementSurface = (typeof SETTLEMENT_SURFACES)[number];
export const settlementSurfaceSchema = z.enum(SETTLEMENT_SURFACES);

/** 谁放行的：人审的结算端，或 `policy`（不经人审、按平台规则当场放行）。 */
export type ApprovalDecider = SettlementSurface | "policy";
export const APPROVAL_DECIDERS = [
  ...SETTLEMENT_SURFACES,
  "policy",
] as const satisfies readonly ApprovalDecider[];
export const approvalDeciderSchema = z.enum(APPROVAL_DECIDERS);

/** 同一种类里个别动作的收窄（如开实盘只认手机）：没给的项沿用种类声明。 */
export interface ApprovalActionOverride {
  readonly settleOn?: readonly SettlementSurface[];
  readonly editable?: boolean;
}

/**
 * 一个审批种类的声明（ADR-0321 §3）：种类、理由码、TTL、执行什么都归持有它的能力 context，本包只认这份声明。
 * - `ttlMs(origin)`：按来源定审批时长（聊天短、Routine 长…），`O` 是持有方的来源类型；
 * - `settleOn`：哪些结算端能**批准**（拒绝不限端）；
 * - `editable`：能否「带修改批准」；
 * - `actions`：按动作覆盖上面两项。
 */
export interface ApprovalKindSpec<K extends string = string, O = unknown> {
  readonly kind: K;
  readonly ttlMs: (origin: O) => number;
  readonly settleOn: readonly SettlementSurface[];
  readonly editable: boolean;
  readonly actions?: Readonly<Record<string, ApprovalActionOverride>>;
}

/** 持有方的种类声明表：没声明的种类不能建审批。 */
export type ApprovalKindSpecs<K extends string = string, O = unknown> = Readonly<
  Partial<Record<K, ApprovalKindSpec<K, O>>>
>;

/** 该动作能在哪些端批准（动作覆盖优先）。 */
export function settleOnOf(
  spec: Pick<ApprovalKindSpec, "settleOn" | "actions">,
  action: string,
): readonly SettlementSurface[] {
  return spec.actions?.[action]?.settleOn ?? spec.settleOn;
}

/** 该动作能否「带修改批准」（动作覆盖优先）。 */
export function isEditable(
  spec: Pick<ApprovalKindSpec, "editable" | "actions">,
  action: string,
): boolean {
  return spec.actions?.[action]?.editable ?? spec.editable;
}
