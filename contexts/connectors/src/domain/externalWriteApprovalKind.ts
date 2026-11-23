import type { ApprovalKindSpec, SettlementSurface } from "@sigla/approval-protocol";

// `external_write` 审批种类的声明（ADR-0321 §3，ADR-0290 §5）：持有方是 connectors，组合根并进核心的种类声明表。

/**
 * 对外写的审批时长（ADR-0290 §5 / §7）：聊天与 Routine 来源都缺省 24 h——不动资金、没有报价会过时，要等所有者回来；清单可以给单个 tool
 * 声明更短的（`approvalTtlMs`）。
 */
export const EXTERNAL_WRITE_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/** 会话端与 Telegram 按钮都能批（Telegram 上哪些能出按钮由 `telegramApprovalTier` 再分档，ADR-0306 §7）。 */
const ANY_SURFACE: readonly SettlementSurface[] = ["mobile", "web", "desktop", "telegram"];

/** `editable` = 装配处给的「允许带修改批准」的动作表（执行表会消费修改载荷的那几个）。 */
export function externalWriteApprovalKindSpec<O>(
  editable: Readonly<Record<string, { readonly editable: boolean }>> = {},
): ApprovalKindSpec<"external_write", O> {
  return {
    kind: "external_write",
    ttlMs: () => EXTERNAL_WRITE_APPROVAL_TTL_MS,
    settleOn: ANY_SURFACE,
    editable: false,
    actions: editable,
  };
}
