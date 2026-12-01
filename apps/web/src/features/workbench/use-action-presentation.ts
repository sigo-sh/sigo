import {
  DESKTOP_MENU_ACTIONS,
  DESKTOP_TERMINAL_EXIT,
  SHORTCUT_ACTIONS,
  TERMINAL_ENTRY,
  shortcutScopeLabel,
  sidebarActionLabel,
  terminalExitLabel,
  webShortcutChord,
  type ShortcutId,
} from "@sigo/keymap";

import { useTerminalKeyboardCalibration } from "../settings/terminal-keyboard-preferences.ts";
import { desktopPlatform } from "./desktop-shortcuts.ts";
import { useFocusedTerminal } from "./focused-terminal.ts";
import {
  isApple,
  platformShortcutBindings,
  useShortcutLayout,
  useShortcutTargets,
} from "./shortcuts.ts";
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
  const layout = useShortcutLayout();
  const platform = desktopPlatform(navigator.userAgent);
  const calibration = useTerminalKeyboardCalibration();
  const terminal = useFocusedTerminal();
  const exit = host
    ? DESKTOP_TERMINAL_EXIT
    : calibration === "F12" || calibration === "F9"
      ? calibration
      : undefined;

  const rows = ACTION_IDS.map((id) => {
    const [name, defaultTarget, condition] = SHORTCUT_ACTIONS[id];
    const action = targets.get(id);
    const local = id === "enter-terminal-input" || id === "leave-terminal-input";
    const hostClipboard = (id === "copy" || id === "paste") && (!host || isApple);
    const nativeKeys = DESKTOP_MENU_ACTIONS.some((item) => item.id === id);
    const bindings = hostClipboard
      ? platformShortcutBindings(id, false, platform, false)
      : local
        ? exit
          ? [id === "enter-terminal-input" ? TERMINAL_ENTRY : terminalExitLabel(exit)]
          : []
        : host && !nativeKeys
          ? []
          : platformShortcutBindings(id, host, platform, layout.has(id));
    const unavailable =
      id === "command-palette"
        ? paletteUnavailable
        : local
          ? !exit
            ? "需先校准退出键"
            : !terminal
              ? "没有当前终端"
              : undefined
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
      label: id === "toggle-sidebar" ? sidebarActionLabel(action?.sidebarCollapsed ?? false) : name,
      scope: !host && webShortcutChord(id, isApple) ? "终端输入" : shortcutScopeLabel(id),
      target: action?.targetLabel ?? defaultTarget,
      condition,
      unavailable,
      bindings,
      mode: bindings.length
        ? hostClipboard
          ? "宿主事件"
          : local
            ? "具名键"
            : host
              ? "字符"
              : "物理位置"
        : undefined,
      local,
    });
  });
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
