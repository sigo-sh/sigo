import {
  isShortcutId,
  type BindingIssue,
  type DesktopTerminalExit,
  type KeyboardPreferences,
  type KeyboardPreferencesBackup,
  type ShortcutId,
  type ShortcutOverride,
} from "@sigo/keymap";

import type { ShortcutConfiguration } from "../workbench/shortcut-configuration.ts";
import { effectiveOptionMode } from "../workbench/terminal-option-keys.ts";

export function createKeyboardPreferencesBackup(
  preferences: KeyboardPreferences,
): KeyboardPreferencesBackup {
  const { host, platform, autoCopy, bindings, optionMode } = preferences;
  return {
    version: 3,
    host,
    platform,
    autoCopy,
    bindings: bindings.map((entry) => {
      if (entry.kind !== "bind") return entry;
      const { allowProgramInput: _confirmation, ...portable } = entry;
      return portable;
    }),
    ...(platform === "macos" && { optionMode: optionMode ?? "native" }),
  };
}

type BackupEntry = KeyboardPreferencesBackup["bindings"][number];
type PreviewRow = {
  entry: BackupEntry;
  excluded: boolean;
  issue?: BindingIssue | "unknown-action" | "unsupported-action";
  conflicts?: readonly ShortcutId[];
};

export function inspectKeyboardBackup(
  configuration: ShortcutConfiguration,
  backup: KeyboardPreferencesBackup,
  excluded: ReadonlySet<string>,
  approved: ReadonlySet<string>,
  {
    terminalExit,
    optionSidesAvailable,
  }: {
    terminalExit?: DesktopTerminalExit | undefined;
    optionSidesAvailable?: boolean;
  } = {},
) {
  const rows: PreviewRow[] = [];
  const proposals: ShortcutOverride[] = [];
  for (const entry of backup.bindings) {
    const { action } = entry;
    if (!isShortcutId(action)) {
      rows.push({ entry, excluded: true, issue: "unknown-action" });
    } else if (!configuration.supported.has(action)) {
      rows.push({ entry, excluded: true, issue: "unsupported-action" });
    } else {
      const candidate = { ...entry, action };
      rows.push({ entry, excluded: excluded.has(action) });
      if (excluded.has(action)) continue;
      if (candidate.kind === "bind") {
        const { allowProgramInput: _sourceConfirmation, ...binding } = candidate;
        proposals.push({ ...binding, ...(approved.has(action) && { allowProgramInput: true }) });
      } else {
        proposals.push(candidate);
      }
    }
  }
  const proposedIssues = configuration.resolveImport(proposals, terminalExit).issues;
  const bindings = proposals.filter(({ action }) => {
    const reason = proposedIssues.get(action)?.reason;
    return (
      reason === undefined ||
      reason === "conflict" ||
      reason === "possible-conflict" ||
      reason === "confirm-program-input"
    );
  });
  const included = new Set(bindings.map(({ action }) => action));
  const issues = configuration.resolveImport(bindings, terminalExit).issues;
  for (const row of rows) {
    const { action } = row.entry;
    if (row.excluded || !isShortcutId(action)) continue;
    const omitted = proposedIssues.get(action);
    if (omitted && !included.has(action)) {
      row.issue = omitted.reason;
      row.excluded = true;
      continue;
    }
    const issue = issues.get(action);
    if (issue) row.issue = issue.reason;
    const conflicts = new Set(issue?.conflicts);
    // 交给终端的条目也可能是另一动作的冲突来源。
    for (const [other, problem] of issues) {
      if (!problem.conflicts.includes(action)) continue;
      conflicts.add(other);
      row.issue = row.issue === "conflict" ? "conflict" : problem.reason;
    }
    if (conflicts.size > 0) {
      row.conflicts = [...conflicts];
    }
  }
  const optionMode =
    backup.platform === "macos" && configuration.environment.platform === "macos"
      ? backup.optionMode
      : undefined;
  const optionUnavailable =
    optionMode !== undefined &&
    effectiveOptionMode(optionMode, optionSidesAvailable ?? false) !== optionMode;
  return {
    rows,
    canApply: issues.size === 0 && (backup.bindings.length === 0 || bindings.length > 0),
    optionUnavailable,
    fields: {
      bindings,
      autoCopy: backup.autoCopy,
      ...(optionMode !== undefined && !optionUnavailable && { optionMode }),
    },
  };
}

export const keyboardPreferenceSaveError = {
  changed: "键盘设置已在另一处修改。请关闭后重新打开并核对当前设置。",
  invalid: "键盘设置无法保存。请核对配置后重试。",
  "preview-changed": "键盘布局或可用能力已变。请重新打开并核对导入预览。",
  unavailable: "无法写入本机设置。请确认存储可用后重试。",
  uncoordinated: "当前宿主无法协调多个窗口的保存。当前设置已保留。",
};
