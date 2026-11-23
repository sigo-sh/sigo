/**
 * 举报处置确认弹窗（照 `web-ops-report` 稿的处置弹窗，SIGLA-2344；ADR-0283 §5 §7）：
 * 原因类别 + 必填备注（No violation 只要备注）；禁言四档（1 小时 / 1 天 / 7 天 / 28 天）；
 * 社交撤权 reviewer 1 / 7 / 30 天，lead 及以上多一档 No end date。执行任何动作都会关单。
 */
import type { OperatorRole, ReportActionKind, ReportReason } from "../../platform/opsApi";
import {
  suspendDurationsFor,
  suspendLimitText,
  type DurationOption,
} from "../../platform/opsRoles";
import { OpsActionDialog } from "../../shell/OpsActionDialog";

export type ReportDialogKind = ReportActionKind | "dismiss";

const HOUR = 3600;
const DAY = 24 * HOUR;
const TIMEOUT_OPTIONS: readonly DurationOption[] = [
  { key: "1h", label: "1 hour", seconds: HOUR },
  { key: "1d", label: "1 day", seconds: DAY },
  { key: "7d", label: "7 days", seconds: 7 * DAY },
  { key: "28d", label: "28 days", seconds: 28 * DAY },
];

const NOTICE = "They get a notice with the reason category, how long it lasts and how to appeal.";
const LOGGED = "Logged to the audit trail under your name.";

interface DialogCopy {
  readonly title: string;
  readonly body: string;
  readonly targetLabel: string;
  readonly confirm: string;
  readonly destructive: boolean;
  readonly foot: string;
}

function copyOf(kind: ReportDialogKind, actor: string, isDm: boolean): DialogCopy {
  switch (kind) {
    case "message_remove":
      return {
        title: "Remove this message?",
        body: isDm
          ? "Both people see “Message removed” in its place. The evidence snapshot stays with this report."
          : "Everyone sees “Message removed” in its place. The evidence snapshot stays with this report.",
        targetLabel: "Message",
        confirm: "Remove message",
        destructive: true,
        foot: NOTICE,
      };
    case "message_hold":
      return {
        title: "Hold this message for review?",
        body: "Others see “This message is pending review”. The author still sees it.",
        targetLabel: "Message",
        confirm: "Hold message",
        destructive: false,
        foot: NOTICE,
      };
    case "message_release":
      return {
        title: "Restore this message?",
        body: "It goes back to normal for everyone.",
        targetLabel: "Message",
        confirm: "Restore message",
        destructive: false,
        foot: LOGGED,
      };
    case "member_timeout":
      return {
        title: `Time out ${actor}?`,
        body: "They can read but not post in this group until it ends.",
        targetLabel: "Member",
        confirm: "Time out",
        destructive: true,
        foot: NOTICE,
      };
    case "member_kick":
      return {
        title: `Remove ${actor} from the group?`,
        body: "They leave the group now and can join again later.",
        targetLabel: "Member",
        confirm: "Remove",
        destructive: true,
        foot: NOTICE,
      };
    case "member_ban":
      return {
        title: `Ban ${actor} from the group?`,
        body: "They leave now, can’t join again and can’t open the group page.",
        targetLabel: "Member",
        confirm: "Ban",
        destructive: true,
        foot: NOTICE,
      };
    case "social_suspend":
      return {
        title: `Suspend ${actor}’s social access?`,
        body: "Read-only in every DM and group on Sigla. Trading isn’t affected.",
        targetLabel: "User",
        confirm: "Suspend",
        destructive: true,
        foot: NOTICE,
      };
    case "dismiss":
      return {
        title: "Close with no violation?",
        body: "Nothing changes for the target. Reporters are told no violation was found.",
        targetLabel: "Report",
        confirm: "Close report",
        destructive: false,
        foot: LOGGED,
      };
  }
}

export interface ReportActionSubmit {
  readonly reason: ReportReason;
  readonly note: string;
  readonly durationSeconds: number | null;
}

/** 举报处置弹窗 = 共用处置弹窗 + 按动作的文案与期限档（禁言四档；撤权按角色，见 `platform/opsRoles`）。 */
export function ReportActionDialog({
  kind,
  actor,
  target,
  isDm,
  role,
  defaultReason,
  pending,
  onCancel,
  onConfirm,
}: {
  readonly kind: ReportDialogKind;
  /** 被处置人的 @handle（标题用）。 */
  readonly actor: string;
  /** 目标一行（消息摘要 / 成员 in 群 / 用户）。 */
  readonly target: string;
  readonly isDm: boolean;
  readonly role: OperatorRole;
  readonly defaultReason: ReportReason;
  readonly pending: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (input: ReportActionSubmit) => void;
}) {
  const copy = copyOf(kind, actor, isDm);
  const durations =
    kind === "member_timeout"
      ? { options: TIMEOUT_OPTIONS, initial: "1d", caption: "Timeouts last up to 28 days." }
      : kind === "social_suspend"
        ? {
            options: suspendDurationsFor(role),
            initial: "7d",
            caption: suspendLimitText(role, "reviewers"),
          }
        : undefined;
  return (
    <OpsActionDialog
      copy={{
        ...copy,
        target,
        notePlaceholder: "What did you see? This goes into the audit log.",
        ...(durations === undefined ? {} : { durations }),
        ...(kind === "dismiss" ? {} : { reason: defaultReason }),
      }}
      pending={pending}
      onCancel={onCancel}
      onConfirm={(input) =>
        onConfirm({
          reason: input.reason ?? defaultReason,
          note: input.note,
          durationSeconds: input.durationSeconds,
        })
      }
    />
  );
}
