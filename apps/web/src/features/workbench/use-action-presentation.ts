import {
  DESKTOP_MENU_ACTIONS,
  DESKTOP_TERMINAL_EXIT,
  isTerminalEditShortcut,
  SHORTCUT_ACTIONS,
  TERMINAL_ENTRY,
  shortcutScopeLabel,
  sidebarActionLabel,
  shortcutChordLabel,
  terminalExitLabel,
  webClipboardChord,
  shortcutBindingScopes,
  type BindingScope,
  type ShortcutId,
} from "@sigo/keymap";

import { useTerminalKeyboardCalibration } from "../settings/terminal-keyboard-preferences.ts";
import { useFocusedTerminal } from "./focused-terminal.ts";
import { bindingIssueLabel } from "./shortcut-configuration.ts";
import { useShortcutConfiguration, useShortcutTargets } from "./shortcuts.ts";
import { useWorkbench } from "./workbench-context.ts";
import { useWorkbenchOverlays } from "./workbench-overlays.tsx";

export type PresentedActionId = ShortcutId | "add-phone";

const ACTION_IDS = Object.keys(SHORTCUT_ACTIONS).filter((id): id is ShortcutId =>
  Object.hasOwn(SHORTCUT_ACTIONS, id),
);

export interface PresentedAction {
  id: PresentedActionId;
  label: string;
  scope: string;
  target: string;
  condition: string;
  unavailable: string | undefined;
  bindings: readonly string[];
  mode: "字符" | "物理位置" | "具名键" | "宿主事件" | undefined;
  /** 焦点动作由终端区直接处理。 */
  local: boolean;
  editableScopes?: readonly BindingScope[] | undefined;
  bindingStatus?: string | undefined;
  searchText: string;
}

function presentation(action: Omit<PresentedAction, "searchText">): PresentedAction {
  return {
    ...action,
    searchText: [
      action.id,
      action.label,
      action.scope,
      action.target,
      action.condition,
      action.unavailable,
      action.mode,
      action.bindingStatus,
      ...action.bindings,
    ]
      .join(" ")
      .toLowerCase(),
  };
}

export function useActionPresentation(): PresentedAction[] {
  const { host, localEnvironmentId } = useWorkbench();
  const targets = useShortcutTargets();
  const { paletteUnavailable } = useWorkbenchOverlays();
  const configuration = useShortcutConfiguration();
  const { apple, platform } = configuration.environment;
  const labelPlatform = apple ? "macos" : platform === "other" ? "linux" : platform;
  const calibration = useTerminalKeyboardCalibration();
  const terminal = useFocusedTerminal();
  const exit = host
    ? DESKTOP_TERMINAL_EXIT
    : calibration === "F12" || calibration === "F9"
      ? calibration
      : undefined;

  const rows = ACTION_IDS.filter((id) => platform === "macos" || !isTerminalEditShortcut(id)).map(
    (id) => {
      const [name, defaultTarget, condition] = SHORTCUT_ACTIONS[id];
      const action = targets.get(id);
      const local = id === "enter-terminal-input" || id === "leave-terminal-input";
      const edit = isTerminalEditShortcut(id);
      const hostClipboard = (id === "copy" || id === "paste") && (!host || apple);
      const nativeKeys = DESKTOP_MENU_ACTIONS.some((item) => item.id === id);
      const override = configuration.overrides.find((item) => item.action === id);
      const issue = configuration.effective.issues.get(id);
      const clipboardChord = hostClipboard ? webClipboardChord(id, apple) : undefined;
      const bindings = hostClipboard
        ? clipboardChord
          ? [shortcutChordLabel(clipboardChord, labelPlatform)]
          : []
        : local
          ? exit
            ? [id === "enter-terminal-input" ? TERMINAL_ENTRY : terminalExitLabel(exit)]
            : []
          : configuration.labels(id);
      const trigger = configuration.effective.bindings.find(({ action }) => action === id)?.trigger;
      const bindingStatus = issue
        ? issue.conflicts.length
          ? `与${issue.conflicts.map((other) => `「${SHORTCUT_ACTIONS[other][0]}」`).join("、")}的键位重叠，已停用。`
          : bindingIssueLabel[issue.reason]
        : override?.kind === "disabled"
          ? "已禁用 · 无键"
          : override?.kind === "terminal"
            ? "交给终端 · 无应用键"
            : override?.kind === "unbound"
              ? "无键"
              : undefined;
      const unavailable =
        id === "command-palette"
          ? paletteUnavailable
          : local
            ? !exit
              ? "需先校准退出键"
              : !terminal
                ? "没有当前终端"
                : undefined
            : edit
              ? terminal
                ? undefined
                : "没有当前终端"
              : action?.available
                ? undefined
                : (action?.unavailableReason ??
                  (id === "new-terminal" && !action
                    ? "没有当前 Space"
                    : action || nativeKeys
                      ? condition
                      : "尚未接入此入口"));
      return presentation({
        id,
        label:
          id === "toggle-sidebar" ? sidebarActionLabel(action?.sidebarCollapsed ?? false) : name,
        scope:
          override?.scope === "terminal" || (!host && bindings.length > 0 && !local)
            ? "终端输入"
            : override?.scope === "workbench"
              ? "工作台"
              : shortcutScopeLabel(id),
        target: action?.targetLabel ?? defaultTarget,
        condition,
        unavailable,
        bindings,
        mode: bindings.length
          ? hostClipboard
            ? "宿主事件"
            : local || trigger?.kind === "named"
              ? "具名键"
              : trigger?.kind === "physical"
                ? "物理位置"
                : "字符"
          : undefined,
        local: local || edit,
        editableScopes: configuration.supported.has(id)
          ? shortcutBindingScopes(id, configuration.environment)
          : undefined,
        bindingStatus,
      });
    },
  );
  if (localEnvironmentId !== undefined) {
    rows.push(
      presentation({
        id: "add-phone",
        label: "添加手机",
        scope: "工作台",
        target: "本机环境",
        condition: "需要本机环境，连接时须登录账号",
        unavailable: undefined,
        bindings: [],
        mode: undefined,
        local: false,
      }),
    );
  }
  return rows;
}
