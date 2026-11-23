import type { WriteIntentSource } from "@sigla/agent-tooling";
import { settleOnOf, type ApprovalKindSpecs } from "@sigla/approval-protocol";
import {
  persistentChangeApprovalKindSpec,
  type ApprovalKind,
  type ApprovalSurfacesOf,
} from "@sigla/bot/server";
import { externalWriteApprovalKindSpec } from "@sigla/connectors/server";
import {
  START_LIVE_DEPLOYMENT_ACTION,
  venueWriteApprovalKindSpec,
} from "@sigla/trade-execution/server";

// 所有者 DO 的审批种类声明表（ADR-0321 §3 / ADR-0327 规则四）：持久变更由核心声明、对外写由 connectors、资金写由交易执行环境，组合根拼成一张。
// `computer_effect` 只留位，不声明 = 建即抛。

/** 声明表。`editableActions` = 允许「带修改批准」的动作（执行表会消费修改载荷的那几个）；装配处给，缺省没有。 */
export function ownerApprovalKindSpecs(
  options: { readonly editableActions?: readonly string[] } = {},
): ApprovalKindSpecs<ApprovalKind, WriteIntentSource> {
  const editable = Object.fromEntries(
    (options.editableActions ?? []).map((action) => [action, { editable: true }]),
  );
  return {
    persistent_change: persistentChangeApprovalKindSpec(editable),
    // 对外写：聊天与 Routine 来源同为 24 h（ADR-0290 §5）；清单给单个 tool 的更短时长由调用方作上限传入
    external_write: externalWriteApprovalKindSpec<WriteIntentSource>(editable),
    venue_write: venueWriteApprovalKindSpec(editable),
  };
}

/** 缺省声明表（不含带修改批准）：只读结算端的地方用（Telegram 分档）。 */
export const OWNER_APPROVAL_KIND_SPECS = ownerApprovalKindSpecs();

/**
 * 审批动作能在哪些端结算（Telegram 分档用）：开实盘（执行环境的 `live_deployment`，SIG-90）只在手机上批；其余按声明表，没声明的 → null。
 */
export const approvalSurfacesOf: ApprovalSurfacesOf = (kind, action) => {
  if (action === START_LIVE_DEPLOYMENT_ACTION) return ["mobile"];
  const spec = (
    OWNER_APPROVAL_KIND_SPECS as Readonly<
      Record<string, (typeof OWNER_APPROVAL_KIND_SPECS)[ApprovalKind]>
    >
  )[kind];
  return spec === undefined ? null : settleOnOf(spec, action);
};
