// 本机活动记录页的文案与图标（SIGLA-2264，稿 `web-bot-audit-log`）：domain 只给枚举，这里映射成面向用户的 msgid。
// 目标串（host + path / 路径 / 命令）原样等宽显示；时间 / 结果 / 由哪端批都在右侧一行。
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  AlertTriangle,
  FileText,
  FolderOpen,
  Globe,
  History,
  Laptop,
  MousePointerClick,
  Phone,
  ShieldCheck,
  TerminalSquare,
  Wifi,
} from "lucide-react";

import type {
  DesktopAuditAction,
  DesktopAuditDay,
  DesktopAuditOutcome,
  DesktopAuditSide,
} from "@sigla/execution-target";
import { formatClockTime } from "@sigla/shared-kernel";

/** 一行的动作标题（「做了 / 想做什么」）。 */
export function auditActionLabel(action: DesktopAuditAction): MessageDescriptor {
  switch (action) {
    case "opened_page":
      return msg`Opened a page`;
    case "listed_tabs":
      return msg`Listed your tabs`;
    case "took_screenshot":
      return msg`Took a screenshot`;
    case "clicked_page":
      return msg`Clicked on a page`;
    case "listed_files":
      return msg`Listed a folder`;
    case "read_file":
      return msg`Read a file`;
    case "wrote_file":
      return msg`Wrote a file`;
    case "copied_file":
      return msg`Copied a file to your cloud computer`;
    case "ran_command":
      return msg`Ran a command`;
    case "wanted_open_page":
      return msg`Wanted to open a page`;
    case "wanted_list_tabs":
      return msg`Wanted to list your tabs`;
    case "wanted_take_screenshot":
      return msg`Wanted to take a screenshot`;
    case "wanted_click_page":
      return msg`Wanted to click on a page`;
    case "wanted_list_files":
      return msg`Wanted to list a folder`;
    case "wanted_read_file":
      return msg`Wanted to read a file`;
    case "wanted_write_file":
      return msg`Wanted to write a file`;
    case "wanted_copy_file":
      return msg`Wanted to copy a file`;
    case "wanted_run_command":
      return msg`Wanted to run a command`;
    case "started_background":
      return msg`Started a background command`;
    case "stopped_background":
      return msg`Stopped a background command`;
    case "finished_background":
      return msg`A background command finished`;
    case "background_killed":
      return msg`A background command was stopped`;
    case "blocked_finance_site":
      return msg`Blocked: exchange and wallet sites are read-only`;
    case "blocked_protected_path":
      return msg`Blocked: that location is protected`;
    case "trust_on":
      return msg`Trust turned on`;
    case "trust_off":
      return msg`Trust turned off`;
    case "approval_phone_added":
      return msg`Approval phone added`;
    case "approval_phone_removed":
      return msg`Approval phone removed`;
    case "connected":
      return msg`Connected this computer`;
    case "connection_changed":
      return msg`Connection changed`;
    case "added_computer":
      return msg`Added as a computer`;
    case "security_incident":
      return msg`Security safeguard reported an issue`;
    default:
      return msg`Activity`;
  }
}

/** 图标（按动作类别；硬拦 / 事故用警示色，由调用方按 tone 上色）。 */
export function auditIcon(action: DesktopAuditAction) {
  switch (action) {
    case "opened_page":
    case "wanted_open_page":
    case "listed_tabs":
    case "wanted_list_tabs":
    case "took_screenshot":
    case "wanted_take_screenshot":
      return Globe;
    case "clicked_page":
    case "wanted_click_page":
      return MousePointerClick;
    case "listed_files":
    case "wanted_list_files":
      return FolderOpen;
    case "read_file":
    case "wanted_read_file":
    case "wrote_file":
    case "wanted_write_file":
    case "copied_file":
    case "wanted_copy_file":
      return FileText;
    case "ran_command":
    case "wanted_run_command":
    case "started_background":
    case "stopped_background":
    case "finished_background":
    case "background_killed":
      return TerminalSquare;
    case "blocked_finance_site":
    case "blocked_protected_path":
    case "security_incident":
      return AlertTriangle;
    case "trust_on":
    case "trust_off":
      return ShieldCheck;
    case "approval_phone_added":
    case "approval_phone_removed":
      return Phone;
    case "connected":
    case "connection_changed":
      return Wifi;
    case "added_computer":
      return Laptop;
    default:
      return History;
  }
}

/** 结果那一行：由哪端批 / 拒绝 / 超时 / 拦下 / 完成。`computerName` = 这台电脑的名字。 */
export function useAuditOutcomeLabel(): (
  outcome: DesktopAuditOutcome,
  computerName: string,
) => string {
  const { t, i18n } = useLingui();
  const where = (side: DesktopAuditSide, byName: string | null, computerName: string): string => {
    if (side === "phone") return byName ?? t`your phone`;
    if (side === "remote") return t`another device`;
    if (side === "trusted") return t`it’s trusted`;
    return computerName;
  };
  const on = (side: DesktopAuditSide, byName: string | null, computerName: string): string =>
    side === "desktop" ? computerName : where(side, byName, computerName);
  return (outcome, computerName) => {
    switch (outcome.kind) {
      case "allowed":
        return outcome.by === "trusted"
          ? t`Ran without asking`
          : i18n._(
              msg({
                message: `Allowed on ${ph({ name: on(outcome.by, outcome.byName, computerName) })}`,
                comment: "Activity log outcome",
              }),
            );
      case "declined":
        return i18n._(
          msg({
            message: `Declined on ${ph({ name: on(outcome.by, outcome.byName, computerName) })}`,
            comment: "Activity log outcome",
          }),
        );
      case "no_answer":
        return t`No answer in 5 minutes`;
      case "away":
        return t`You weren’t at the computer`;
      case "stopped":
        return outcome.by === null
          ? t`Stopped`
          : i18n._(
              msg({
                message: `Stopped from ${ph({ name: on(outcome.by, outcome.byName, computerName) })}`,
                comment: "Activity log outcome",
              }),
            );
      case "blocked":
        return t`Blocked`;
      case "failed":
        return failureLabel(i18n, outcome.code);
      case "finished":
        return outcome.state === "exited" ? t`Finished` : t`Stopped`;
      case "recorded":
        if (outcome.by === null) return t`Recorded`;
        if (outcome.by === "desktop")
          return i18n._(
            msg({ message: `On ${ph({ name: computerName })}`, comment: "Activity log outcome" }),
          );
        return i18n._(
          msg({
            message: `From ${ph({ name: where(outcome.by, null, computerName) })}`,
            comment: "Activity log outcome",
          }),
        );
      case "status":
        return statusLabel(i18n, outcome.status);
      case "incident":
        return i18n._(
          msg({
            message: `Reported · ${ph({ code: outcome.code })}`,
            comment: "Activity log outcome",
          }),
        );
    }
  };
}

type I18n = ReturnType<typeof useLingui>["i18n"];

function failureLabel(i18n: I18n, code: string): string {
  switch (code) {
    case "path_not_found":
      return i18n._(msg`Folder not found`);
    case "capability_unavailable":
      return i18n._(msg`Paused by Sigla`);
    case "command_timeout":
      return i18n._(msg`Hit the time limit`);
    case "desktop_stopped":
      return i18n._(msg`Stopped`);
    case "desktop_busy":
      return i18n._(msg`The computer was busy`);
    case "browser_unavailable":
      return i18n._(msg`Chrome wasn’t available`);
    case "file_too_large":
      return i18n._(msg`File too large`);
    case "element_not_found":
      return i18n._(msg`The page had changed`);
    case "desktop_offline":
      return i18n._(msg`The computer was offline`);
    case "internal":
      return i18n._(msg`Didn’t run`);
    default:
      return i18n._(
        msg({ message: `Didn’t run · ${ph({ code })}`, comment: "Activity log outcome" }),
      );
  }
}

function statusLabel(i18n: I18n, status: string): string {
  switch (status) {
    case "online":
      return i18n._(msg`Online`);
    case "connecting":
      return i18n._(msg`Connecting…`);
    case "offline":
      return i18n._(msg`Offline`);
    case "disabled_remotely":
      return i18n._(msg`Turned off from another device`);
    case "replaced":
      return i18n._(msg`Connected from another window`);
    case "outdated":
      return i18n._(msg`Needs an update`);
    case "removed":
      return i18n._(msg`Removed`);
    case "idle":
      return i18n._(msg({ message: "Off", context: "toggle-state" }));
    default:
      return status;
  }
}

/** 结果那一行的颜色（硬拦 / 失败 / 事故用警示色，拒绝用短色，其余次要色）。 */
export function auditOutcomeTone(
  outcome: DesktopAuditOutcome,
): "default" | "warn" | "deny" | "muted" {
  switch (outcome.kind) {
    case "blocked":
    case "failed":
    case "incident":
      return "warn";
    case "declined":
      return "deny";
    case "stopped":
    case "no_answer":
    case "away":
      return "muted";
    default:
      return "default";
  }
}

/** 一天的标题：Today / Yesterday / 本地日期。 */
export function useDayLabel(): (day: DesktopAuditDay, now: Date) => string {
  const { t, i18n } = useLingui();
  return (day, now) => {
    const date = parseDay(day.day);
    if (date === null) return day.day;
    const diff = Math.round((startOfDay(now).getTime() - date.getTime()) / 86_400_000);
    if (diff === 0) return t({ message: "Today", context: "bot-audit-day" });
    if (diff === 1) return t`Yesterday`;
    return i18n.date(date, { dateStyle: "medium" });
  };
}

/** 行的时刻：`HH:mm`（24 小时制，与稿一致；不随 locale 切成 12 小时制）。 */
export function useAuditTime(): (at: string) => string {
  const { i18n } = useLingui();
  return (at) => formatClockTime(Date.parse(at), i18n.locale);
}

function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function startOfDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

/** 页底遥测字段白名单（ADR-0271 §6）：说清楚有什么，比只说没什么更可信。 */
export const TELEMETRY_FIELDS: readonly {
  readonly label: MessageDescriptor;
  readonly text: MessageDescriptor;
}[] = [
  {
    label: msg`Security signals`,
    text: msg`The kind of safeguard that fired and its code, for example a blocked exchange page or a rejected click.`,
  },
  {
    label: msg`Errors`,
    text: msg`Error codes and which kind of capability they came from: browser, files or commands.`,
  },
  {
    label: msg`Confirmations`,
    text: msg`Whether each confirmation was allowed, declined or timed out, and whether it was answered here or on a phone.`,
  },
  { label: msg`Versions`, text: msg`Sigla and macOS versions.` },
  {
    label: msg`Counts`,
    text: msg`How many times each of these happened, grouped into windows of up to 15 minutes.`,
  },
];
