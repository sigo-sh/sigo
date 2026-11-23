// 手机批准卡拉的那一份（`GET /desktop-approvals/:requestId`，规格 §4.3 / §4.4，SIGLA-2253）：
// 执行器要推手机时把这次确认的 `requestId` 与给人看的结构化动作交给 DO，DO 存在内存里供审批手机拉取；
// 手机签的是这里的 `actionHash`（DO 账上那一份），执行器再拿它即将执行的动作重算比对。
//
// 零运行时依赖：经 `.` 门进两壳、经 `/server` 门进 apps/bot。

/** 推送点开的目标：手机批准卡（推送 data `to`，配 `r = requestId`）。 */
export const DESKTOP_APPROVAL_DEEP_LINK_TARGET = "desktop_approval";

export const DESKTOP_APPROVAL_FIELD_KINDS = [
  "url",
  "element",
  "text",
  "path",
  "content",
  "command",
  "cwd",
] as const;
export type DesktopApprovalFieldKind = (typeof DESKTOP_APPROVAL_FIELD_KINDS)[number];

/** 两端同一份结构化动作（电脑确认窗与手机批准卡）。 */
export interface DesktopApprovalContentView {
  readonly botName: string;
  /** 用户原话摘要（「你的请求」，SIGLA-2266）；Routine / 旧执行器没带 → null。 */
  readonly userIntent: string | null;
  readonly category: "browser" | "files" | "command";
  readonly fields: readonly { readonly kind: DesktopApprovalFieldKind; readonly value: string }[];
  readonly tainted: boolean;
  readonly background: boolean;
}

/**
 * 批准请求的状态：`pending` 可批；`allowed` / `denied` 已有结论（`by` 哪端）；`closed` 不再等（超时 / 你不在电脑前 /
 * 停止 / 结果已回）。
 */
export const DESKTOP_APPROVAL_STATUSES = ["pending", "allowed", "denied", "closed"] as const;
export type DesktopApprovalStatus = (typeof DESKTOP_APPROVAL_STATUSES)[number];

/**
 * 节点报的确认状态 → 批准请求状态（`pending` / `trusted` 不改它，回 null）：允许 / 拒绝是结论，其余（超时 / 你不在电脑前 /
 * 停止）都是「不再等」。
 */
export function desktopApprovalStatusOf(
  state: "pending" | "allowed" | "denied" | "timeout" | "user_away" | "trusted" | "stopped",
): Exclude<DesktopApprovalStatus, "pending"> | null {
  switch (state) {
    case "pending":
    case "trusted":
      return null;
    case "allowed":
    case "denied":
      return state;
    default:
      return "closed";
  }
}

/** 还在等的批准请求过了期限也算「不再等」（DO 内存态没被超时帧收掉时兜底）。 */
export function desktopApprovalOpen(
  record: { readonly status: DesktopApprovalStatus; readonly expiresAt: string },
  now: Date,
): boolean {
  return record.status === "pending" && Date.parse(record.expiresAt) > now.getTime();
}

export interface DesktopApprovalRequestView {
  readonly requestId: string;
  readonly nodeId: string;
  readonly nodeName: string;
  readonly actionHash: string;
  readonly content: DesktopApprovalContentView;
  /** ISO：过了就不用再批。 */
  readonly expiresAt: string;
  readonly status: DesktopApprovalStatus;
  readonly by: "desktop" | "phone" | null;
  /** `by: "phone"` 时的审批手机名。 */
  readonly byName: string | null;
  /** 这部手机在这台电脑上的审批手机 id；不是审批手机 → null（批准卡只读）。 */
  readonly approverId: string | null;
}
