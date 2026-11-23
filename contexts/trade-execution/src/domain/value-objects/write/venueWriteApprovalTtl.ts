import type { WriteIntentSource } from "@sigla/agent-tooling";
import type { ApprovalKindSpec } from "@sigla/approval-protocol";

// venue 写审批的时长（SIG-87 从 bot 的审批实体搬来：写管线建卡、bot 的种类声明与两壳的 webhook 卡头共用这一份）。

/**
 * venue 写的审批时长（SIGLA-1832，ADR-0218 §3）：聊天来源 5 min（报价几分钟就旧了，批准时还会现价重跑闸）；Routine 来源 30 min（等推送
 * 把人叫回来，覆盖最短的 15 / 30 min 检查节拍）；webhook 来件唤起的 5 min（信号有时效，ADR-0305 §6）。
 */
export const VENUE_WRITE_APPROVAL_TTL_MS = {
  user: 5 * 60 * 1000,
  routine: 30 * 60 * 1000,
  webhook: 5 * 60 * 1000,
} as const;

/** 开实盘审批（`live_deployment`，SIG-90）：24 h，覆盖隔夜；过期即作废、不补执行（同持久变更）。 */
export const LIVE_DEPLOYMENT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * bot 侧 `venue_write` 投影的审批种类声明（ADR-0321 §3，SIG-234 从 bot 核心的声明表迁来）：资金写整类只能在手机上批准（ADR-0306 §7，SIG-186）；
 * 策略部署来源当场放行执行、从不等人确认，时长只兜驱逐后的收口，按聊天的短时长。
 */
export function venueWriteApprovalKindSpec(
  editable: Readonly<Record<string, { readonly editable: boolean }>> = {},
): ApprovalKindSpec<"venue_write", WriteIntentSource> {
  return {
    kind: "venue_write",
    ttlMs: (source) => VENUE_WRITE_APPROVAL_TTL_MS[source === "routine" ? "routine" : "user"],
    settleOn: ["mobile"],
    editable: false,
    actions: editable,
  };
}
