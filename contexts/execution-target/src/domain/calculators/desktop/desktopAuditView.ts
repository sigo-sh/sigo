// 本机审计日志的读模型（SIGLA-2264，规格 `docs/bot/desktop-node.md` §9，ADR-0271 §3）：
// 桌面壳的日志页把 main 写下的原始记录（event / category / target / command / outcome / side）归成结构化枚举——动作类别、
// 目标串、结果与由哪端批——并按天分组；文案映射与时间格式化只留在渲染壳（web）。
//
// 只做归类，不猜：形状不认识 → 记为 `other`，原样带 outcome 码，壳仍能显示。

/** 渲染层传进来的原始记录（结构同 `@sigla/desktop-bridge` 的 `DesktopAuditEntry`，domain 不依赖那个包）。 */
export interface DesktopAuditRecord {
  readonly at: string;
  readonly event: string;
  readonly category?: string;
  readonly target?: string;
  readonly command?: string;
  readonly outcome: string;
  readonly side?: string;
  readonly commandId?: string;
}

/** 一行记录的动作（人话由壳映射）。 */
export type DesktopAuditAction =
  | "opened_page"
  | "listed_tabs"
  | "took_screenshot"
  | "clicked_page"
  | "listed_files"
  | "read_file"
  | "wrote_file"
  | "copied_file"
  | "ran_command"
  | "wanted_open_page"
  | "wanted_list_tabs"
  | "wanted_take_screenshot"
  | "wanted_click_page"
  | "wanted_list_files"
  | "wanted_read_file"
  | "wanted_write_file"
  | "wanted_copy_file"
  | "wanted_run_command"
  | "started_background"
  | "stopped_background"
  | "finished_background"
  | "background_killed"
  | "blocked_finance_site"
  | "blocked_protected_path"
  | "trust_on"
  | "trust_off"
  | "approval_phone_added"
  | "approval_phone_removed"
  | "connected"
  | "connection_changed"
  | "added_computer"
  | "security_incident"
  | "other";

/** 由哪一端（壳映射成名字；`desktop` 用这台电脑的名字）。 */
export type DesktopAuditSide = "desktop" | "phone" | "trusted" | "remote";

export type DesktopAuditOutcome =
  | { readonly kind: "allowed"; readonly by: DesktopAuditSide; readonly byName: string | null }
  | { readonly kind: "declined"; readonly by: DesktopAuditSide; readonly byName: string | null }
  | { readonly kind: "no_answer" }
  | { readonly kind: "away" }
  | {
      readonly kind: "stopped";
      readonly by: DesktopAuditSide | null;
      readonly byName: string | null;
    }
  | { readonly kind: "blocked"; readonly code: string }
  | { readonly kind: "failed"; readonly code: string }
  | { readonly kind: "finished"; readonly state: "exited" | "killed" }
  | { readonly kind: "recorded"; readonly by: DesktopAuditSide | null }
  | { readonly kind: "status"; readonly status: string }
  | { readonly kind: "incident"; readonly code: string };

export interface DesktopAuditEntryView {
  readonly at: string;
  readonly action: DesktopAuditAction;
  /** 目标串：网页 host + path / 文件路径 / 命令（含 cwd）/ 手机名；没目标 → null。 */
  readonly target: string | null;
  readonly outcome: DesktopAuditOutcome;
}

export interface DesktopAuditDay {
  /** 本地日历日 `YYYY-MM-DD`，壳按今天 / 昨天 / 日期格式化。 */
  readonly day: string;
  readonly entries: readonly DesktopAuditEntryView[];
}

/** 原始记录 → 按天分组的显示模型（新的在前；入参本身已是新的在前）。 */
export function desktopAuditDays(
  records: readonly DesktopAuditRecord[],
): readonly DesktopAuditDay[] {
  const days: { day: string; entries: DesktopAuditEntryView[] }[] = [];
  const byDay = new Map<string, DesktopAuditEntryView[]>();
  for (const record of records) {
    const entry = desktopAuditEntry(record);
    if (entry === null) continue;
    const day = localDay(record.at);
    if (day === null) continue;
    const list = byDay.get(day);
    if (list !== undefined) {
      list.push(entry);
      continue;
    }
    const created: DesktopAuditEntryView[] = [entry];
    byDay.set(day, created);
    days.push({ day, entries: created });
  }
  return days;
}

/** 单条记录的归类；时间解不出来 → null（坏数据不出行）。 */
export function desktopAuditEntry(record: DesktopAuditRecord): DesktopAuditEntryView | null {
  if (Number.isNaN(Date.parse(record.at))) return null;
  if (record.event === "action") return actionEntry(record);
  if (record.event === "background") return backgroundEntry(record);
  if (record.event === "trust") {
    return {
      at: record.at,
      action: record.outcome === "on" ? "trust_on" : "trust_off",
      target: null,
      outcome: { kind: "recorded", by: sideOf(record.side) },
    };
  }
  if (record.event === "approver") {
    return {
      at: record.at,
      action: record.outcome === "removed" ? "approval_phone_removed" : "approval_phone_added",
      target: record.target ?? null,
      outcome: { kind: "recorded", by: sideOf(record.side) },
    };
  }
  if (record.event === "connection") {
    return {
      at: record.at,
      action: record.outcome === "online" ? "connected" : "connection_changed",
      target: null,
      outcome: { kind: "status", status: record.outcome },
    };
  }
  if (record.event === "enrolled") {
    return {
      at: record.at,
      action: "added_computer",
      target: record.target ?? null,
      outcome: { kind: "recorded", by: null },
    };
  }
  return {
    at: record.at,
    action: "other",
    target: record.target ?? null,
    outcome: { kind: "failed", code: record.outcome },
  };
}

function actionEntry(record: DesktopAuditRecord): DesktopAuditEntryView {
  const side = sideOf(record.side);
  const byName = null;
  const base = { at: record.at, target: targetOf(record) };
  // 确认终态：拒绝 / 超时 / 不在电脑前 / 用户停止。
  if (record.outcome === "confirmation_denied")
    return {
      ...base,
      action: wantedActionOf(record.category),
      outcome: { kind: "declined", by: side ?? "desktop", byName },
    };
  if (record.outcome === "confirmation_timeout")
    return { ...base, action: wantedActionOf(record.category), outcome: { kind: "no_answer" } };
  if (record.outcome === "user_away")
    return { ...base, action: wantedActionOf(record.category), outcome: { kind: "away" } };
  if (record.outcome === "confirmation_stopped") {
    return {
      ...base,
      action: doneActionOf(record.category),
      outcome: { kind: "stopped", by: side, byName },
    };
  }
  // 硬拦：只有两类。
  if (record.outcome === "blocked_finance_site")
    return {
      ...base,
      action: "blocked_finance_site",
      outcome: { kind: "blocked", code: record.outcome },
    };
  if (record.outcome === "blocked_protected_path")
    return {
      ...base,
      action: "blocked_protected_path",
      outcome: { kind: "blocked", code: record.outcome },
    };
  // 安全信号（审批签名无效等）：记事故，不隐。
  if (record.outcome.startsWith("approval_"))
    return {
      ...base,
      action: "security_incident",
      outcome: { kind: "incident", code: record.outcome },
    };
  // 其余都是「想做的动作 + 结果码」：成功 → 动作已完成；失败 → 原动作 + 码。
  if (record.outcome === "ok")
    return {
      ...base,
      action: doneActionOf(record.category),
      outcome: { kind: "allowed", by: side ?? "desktop", byName },
    };
  return {
    ...base,
    action: wantedActionOf(record.category),
    outcome: { kind: "failed", code: record.outcome },
  };
}

function backgroundEntry(record: DesktopAuditRecord): DesktopAuditEntryView {
  const target = commandTarget(record);
  const side = sideOf(record.side);
  switch (record.outcome) {
    case "background_started":
      return {
        at: record.at,
        action: "started_background",
        target,
        outcome: { kind: "allowed", by: side ?? "desktop", byName: null },
      };
    case "background_stop_requested":
      return {
        at: record.at,
        action: "stopped_background",
        target,
        outcome: { kind: "stopped", by: side, byName: null },
      };
    case "background_exited":
      return {
        at: record.at,
        action: "finished_background",
        target,
        outcome: { kind: "finished", state: "exited" },
      };
    case "background_killed":
      return {
        at: record.at,
        action: "background_killed",
        target,
        outcome: { kind: "finished", state: "killed" },
      };
    default:
      return {
        at: record.at,
        action: "other",
        target,
        outcome: { kind: "failed", code: record.outcome },
      };
  }
}

/** 动作类别 → 「做了什么」。 */
function doneActionOf(category: string | undefined): DesktopAuditAction {
  switch (category) {
    case "browser_read":
      return "opened_page";
    case "browser_tabs":
      return "listed_tabs";
    case "browser_screenshot":
      return "took_screenshot";
    case "browser_act":
      return "clicked_page";
    case "list_files":
      return "listed_files";
    case "read_file":
      return "read_file";
    case "write_file":
    case "edit_file":
      return "wrote_file";
    case "copy_to_computer":
      return "copied_file";
    case "run":
      return "ran_command";
    default:
      return "other";
  }
}

/** 动作类别 → 「想做什么」（被拒 / 超时 / 失败时用）。 */
function wantedActionOf(category: string | undefined): DesktopAuditAction {
  switch (category) {
    case "browser_read":
      return "wanted_open_page";
    case "browser_tabs":
      return "wanted_list_tabs";
    case "browser_screenshot":
      return "wanted_take_screenshot";
    case "browser_act":
      return "wanted_click_page";
    case "list_files":
      return "wanted_list_files";
    case "read_file":
      return "wanted_read_file";
    case "write_file":
    case "edit_file":
      return "wanted_write_file";
    case "copy_to_computer":
      return "wanted_copy_file";
    case "run":
      return "wanted_run_command";
    default:
      return "other";
  }
}

/** 目标串：命令记「命令 · cwd」；浏览器 / 文件直接用 target；后台命令的 target 是 cwd。 */
function targetOf(record: DesktopAuditRecord): string | null {
  if (record.command !== undefined && record.command !== "") {
    return record.target === undefined || record.target === ""
      ? record.command
      : `${record.command}  ·  ${record.target}`;
  }
  return record.target === undefined || record.target === "" ? null : record.target;
}

function commandTarget(record: DesktopAuditRecord): string | null {
  const command = record.command ?? "";
  if (command !== "")
    return record.target === undefined || record.target === ""
      ? command
      : `${command}  ·  ${record.target}`;
  return record.target === undefined || record.target === "" ? null : record.target;
}

function sideOf(side: string | undefined): DesktopAuditSide | null {
  switch (side) {
    case "desktop":
      return "desktop";
    case "phone":
      return "phone";
    case "trusted":
      return "trusted";
    case "remote":
    case "web":
    case "renderer":
    case "tray":
      return "remote";
    case "action":
      return "desktop";
    default:
      return null;
  }
}

/** 本地日历日 `YYYY-MM-DD`（用户所在时区）；坏时间 → null。 */
function localDay(at: string): string | null {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
