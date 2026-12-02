import {
  isWebHostKey,
  matchesTerminalEntry,
  matchesTerminalExit,
  TERMINAL_ENTRY,
  terminalExitLabel,
  webKeyboardHost,
} from "@sigo/keymap";
import type { TerminalReference } from "@sigo/terminals/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useLayoutEffect, useState, type KeyboardEvent, type RefObject } from "react";

import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import type { EnvironmentClient } from "../environment/environment-api.ts";
import { environmentQuery } from "../environment/use-environment.ts";
import {
  effectiveTerminalExit,
  useTerminalKeyboardCalibration,
} from "../settings/terminal-keyboard-preferences.ts";
import { desktopPlatform } from "./desktop-shortcuts.ts";
import {
  canRunShortcut,
  consumeFocusKey,
  isApple,
  isForwardedHostKey,
  registerTerminalComposition,
} from "./shortcuts.ts";
import { desktopTerminalPasteRoute } from "./terminal-paste-key.ts";
import type { ViewerConnection } from "./terminal-session-types.ts";

const browserKeyboardHost = webKeyboardHost(navigator.userAgent);

export function useTerminalKeyboardAccess(
  connection: RefObject<ViewerConnection | null>,
  viewport: RefObject<HTMLDivElement | null>,
  toolbar: RefObject<HTMLElement | null>,
  visible: boolean,
  viewing: boolean,
  { client, reference }: { client: EnvironmentClient; reference: TerminalReference },
) {
  const desktop = !!useDesktopBridge();
  const queries = useQueryClient();
  const { environmentId, coreId, address } = reference;
  const calibration = useTerminalKeyboardCalibration(desktop ? "desktop" : "web");
  const exit = effectiveTerminalExit(calibration);
  const enabled = visible && exit !== undefined;
  const [inputActive, setInputActive] = useState(false);
  const guideId = useId();
  useLayoutEffect(() => {
    connection.current?.terminal?.setInputEnabled(enabled);
  }, [connection, enabled]);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element)
      return registerTerminalComposition(
        element,
        () => connection.current?.terminal?.isComposing() ?? false,
        () => connection.current?.terminal?.hasFocus() ?? false,
        () => {
          const local = client.target.via === "local";
          const environment = local
            ? queries.getQueryData(environmentQuery(client, desktop, "terminals").queryKey)
            : undefined;
          return (
            desktopTerminalPasteRoute(
              desktopPlatform(navigator.userAgent),
              local,
              { environmentId, coreId, address },
              environment?.kind === "directory" ? environment.directory : undefined,
            ) === "terminal-key"
          );
        },
      );
  }, [address, client, connection, coreId, desktop, environmentId, queries, viewport]);

  function enter() {
    if (enabled && viewing) connection.current?.terminal?.focus();
  }

  function focusOutput() {
    const output = viewport.current;
    if (!output || output.closest("[hidden], [inert]")) return;
    connection.current?.terminal?.cancelComposition();
    output.focus({ preventScroll: true });
  }

  function onKeyDownCapture(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !desktop &&
      visible &&
      event.target === event.currentTarget &&
      document.activeElement === event.currentTarget &&
      event.key === TERMINAL_ENTRY &&
      event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      const trigger = toolbar.current?.querySelector<HTMLButtonElement>(
        "button[data-pane-menu]:not(:disabled):not([aria-disabled=true])",
      );
      if (
        trigger &&
        trigger.getClientRects().length > 0 &&
        !trigger.closest("[hidden], [inert], [aria-hidden=true]") &&
        consumeFocusKey(event.nativeEvent)
      ) {
        event.stopPropagation();
        trigger.focus({ preventScroll: true });
        return;
      }
    }
    const terminal = connection.current?.terminal;
    if (!terminal || !enabled || !viewing || !exit) return;
    const enterInput = event.target === event.currentTarget && matchesTerminalEntry(event);
    const exitInput = terminal.hasFocus() && matchesTerminalExit(event, exit);
    if (
      terminal.hasFocus() &&
      canRunShortcut(event.nativeEvent) &&
      ((!desktop &&
        (!event.repeat || ["KeyC", "KeyV"].includes(event.code)) &&
        isWebHostKey(event.nativeEvent, isApple, browserKeyboardHost)) ||
        (desktop &&
          !isApple &&
          !isForwardedHostKey(event.nativeEvent) &&
          event.ctrlKey &&
          event.shiftKey &&
          !event.altKey &&
          !event.metaKey &&
          ["c", "v"].includes(event.key.toLowerCase())))
    ) {
      event.stopPropagation();
      return;
    }
    if ((!enterInput && !exitInput) || !consumeFocusKey(event.nativeEvent)) return;
    event.stopPropagation();
    if (enterInput) enter();
    else focusOutput();
  }

  return {
    enabled,
    desktop,
    guideId,
    inputActive: enabled && inputActive,
    exitLabel: exit === undefined ? undefined : terminalExitLabel(exit),
    preferenceError:
      calibration === "invalid"
        ? "已保存的退出键无法读取。请重新校准后进入输入。"
        : calibration === "unavailable"
          ? "浏览器站点存储不可用。恢复存储权限后可校准退出键。"
          : undefined,
    enter,
    focusOutput,
    viewportHandlers: {
      onKeyDownCapture,
      onFocusCapture: () => setInputActive(connection.current?.terminal?.hasFocus() ?? false),
      onBlurCapture: () => setInputActive(false),
    },
  };
}
