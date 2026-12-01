import type { TerminalPasteBlock, TerminalPasteFailure, TerminalView } from "@sigo/terminal-view";
import { useState, type RefObject } from "react";

import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { readTerminalAutoCopy } from "../settings/terminal-keyboard-preferences.ts";
import { isShortcutTarget, useShortcut } from "./shortcuts.ts";
import type { ViewerConnection } from "./terminal-session-types.ts";
import { clipboardFailure, userTerminalClipboard } from "./user-terminal-clipboard.ts";

const pasteReason: Record<TerminalPasteFailure, string> = {
  inactive: "请先进入当前终端的输入区。",
  composing: "请先结束输入法组字。",
  "mode-sync": "终端模式正在同步，请稍后再粘贴。",
  empty: "剪贴板中没有可粘贴的纯文本。",
  "unsafe-paste": "未能粘贴。内容含无法安全清理的终端标记，请移除后重试。",
};

export function useTerminalClipboard(
  connection: RefObject<ViewerConnection | null>,
  viewport: RefObject<HTMLDivElement | null>,
  {
    target,
    active,
    inputEnabled,
    report,
  }: { target: string; active: boolean; inputEnabled: boolean; report: (message: string) => void },
) {
  const desktop = useDesktopBridge();
  const [hasSelection, setHasSelection] = useState(false);
  const [modePending, setModePending] = useState(false);
  const clipboard = userTerminalClipboard(desktop);

  function usable(
    viewer: ViewerConnection | null,
  ): viewer is ViewerConnection & { terminal: TerminalView } {
    return !!(
      viewer?.terminal &&
      !viewer.signal.aborted &&
      viewer.visible &&
      viewport.current?.isConnected &&
      !viewport.current.closest("[inert], [hidden]") &&
      !document.hidden &&
      document.hasFocus()
    );
  }

  async function copy(text: string) {
    if (!clipboard) return report(clipboardFailure("copy", !!desktop, "unavailable"));
    try {
      await clipboard.writeText(text);
    } catch {
      report(clipboardFailure("copy", !!desktop, "failed"));
    }
  }

  async function paste(
    viewer: ViewerConnection & { terminal: TerminalView },
    read: () => Promise<string>,
  ) {
    const { terminal, visibilityRevision, inputRevision } = viewer;
    const originFocus = document.activeElement;
    let text: string;
    try {
      text = await read();
    } catch {
      report(clipboardFailure("paste", !!desktop, "failed"));
      return;
    }
    const focus = document.activeElement;
    if (
      connection.current !== viewer ||
      !usable(viewer) ||
      viewer.terminal !== terminal ||
      viewer.visibilityRevision !== visibilityRevision ||
      viewer.inputRevision !== inputRevision ||
      viewer.inputMode?.() === "blocked" ||
      !isShortcutTarget("paste", target) ||
      (focus !== originFocus && focus !== document.body && !viewport.current?.contains(focus))
    ) {
      report("未能粘贴。目标终端已切换，请回到终端后重试。");
      return;
    }
    terminal.paste(text);
  }

  const pasteBlock: TerminalPasteBlock | undefined = !inputEnabled
    ? "inactive"
    : modePending
      ? "mode-sync"
      : undefined;
  useShortcut(
    "copy",
    () => {
      const viewer = connection.current;
      if (!usable(viewer) || viewer.terminal.isComposing()) return false;
      const text = viewer.terminal.getSelection();
      if (!text) return false;
      void copy(text);
    },
    {
      registered: active,
      available: hasSelection,
      target,
      unavailableReason: "请先选中终端文本。",
    },
  );
  useShortcut(
    "paste",
    () => {
      const viewer = connection.current;
      if (!usable(viewer) || viewer.inputMode?.() === "blocked" || viewer.terminal.pasteBlocked)
        return false;
      if (!clipboard) {
        report(clipboardFailure("paste", !!desktop, "unavailable"));
        return;
      }
      void paste(viewer, () => clipboard.readText());
    },
    {
      registered: active,
      available: !pasteBlock,
      target,
      ...(pasteBlock && { unavailableReason: pasteReason[pasteBlock] }),
    },
  );

  function attach(view: TerminalView) {
    setHasSelection(!!view.getSelection());
    setModePending(view.pasteModePending);
    const stopMode = view.on("pasteModePending", setModePending);
    const stopPaste = view.on("pasteRejected", (reason) => report(pasteReason[reason]));
    const stopSelection = view.on("selection", (text) => {
      setHasSelection(!!text);
      const viewer = connection.current;
      if (
        text &&
        usable(viewer) &&
        viewer.terminal === view &&
        readTerminalAutoCopy(desktop ? "desktop" : "web")
      )
        void copy(text);
    });
    return () => {
      stopMode();
      stopPaste();
      stopSelection();
    };
  }

  return attach;
}
