import type { ApprovalStatus } from "./status";

export type ApprovalEvent =
  | { readonly type: "approve"; readonly nowMs: number }
  | { readonly type: "deny" }
  | { readonly type: "expire"; readonly nowMs: number }
  | { readonly type: "executed" }
  | { readonly type: "failed" };

/** 状态机只读的两项：当前状态与过期时刻（epoch ms）。 */
export interface ApprovalState {
  readonly status: ApprovalStatus;
  readonly deadline: number;
}

/**
 * 状态机的唯一推进点。非法迁移回 null（调用方当「已答过」处理，不落库）。
 * - 过了 deadline 的批准不放行（schedule 到点前的窄窗口也不执行）；
 * - `expire` 只在到点后生效；`approved` 卡在执行中（驱逐打断）到点也收成 `failed`，不重跑（ADR-0218 §6）。
 */
export function nextApproval(state: ApprovalState, event: ApprovalEvent): ApprovalStatus | null {
  const from = state.status;
  switch (event.type) {
    case "approve":
      return from === "pending" && event.nowMs < state.deadline ? "approved" : null;
    case "deny":
      return from === "pending" ? "denied" : null;
    case "expire":
      if (event.nowMs < state.deadline) return null;
      if (from === "pending") return "expired";
      return from === "approved" ? "failed" : null;
    case "executed":
      return from === "approved" ? "executed" : null;
    case "failed":
      return from === "approved" ? "failed" : null;
  }
}
