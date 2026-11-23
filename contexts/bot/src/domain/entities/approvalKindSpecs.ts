import type { WriteIntentSource } from "@sigla/agent-tooling";
import type { ApprovalKindSpec, SettlementSurface } from "@sigla/approval-protocol";

import { PERSISTENT_CHANGE_APPROVAL_TTL_MS } from "./approval";

// 核心自己的审批种类声明（ADR-0321 §3）：持久变更（画像 / 提案 / 自写 skill …）。对外写（`external_write`）由 connectors 声明、资金写
// （`venue_write`）由交易执行环境声明，组合根 `apps/bot` 拼成完整声明表（SIG-234，ADR-0327 规则二）。

/** 会话端与 Telegram 按钮都能批（Telegram 上哪些能出按钮由 `telegramApprovalTier` 再分档，ADR-0306 §7）。 */
const ANY_SURFACE: readonly SettlementSurface[] = ["mobile", "web", "desktop", "telegram"];

/** `persistent_change` 的声明。`editable` = 允许「带修改批准」的动作（执行表会消费修改载荷的那几个）。 */
export function persistentChangeApprovalKindSpec(
  editable: Readonly<Record<string, { readonly editable: boolean }>> = {},
): ApprovalKindSpec<"persistent_change", WriteIntentSource> {
  return {
    kind: "persistent_change",
    ttlMs: () => PERSISTENT_CHANGE_APPROVAL_TTL_MS,
    settleOn: ANY_SURFACE,
    editable: false,
    actions: editable,
  };
}
