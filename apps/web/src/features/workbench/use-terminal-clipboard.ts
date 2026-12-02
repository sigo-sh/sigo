import type { TerminalPasteBlock, TerminalPasteFailure, TerminalView } from "@sigo/terminal-view";
import { ImagePasteFailure, terminalImageNotice } from "@sigo/terminals/client";
import { useRef, useState, type RefObject } from "react";

import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { readTerminalAutoCopy } from "../settings/terminal-keyboard-preferences.ts";
import {
  canRunShortcut,
  consumeNativePaste,
  isForwardedHostKey,
  isShortcutTarget,
  useShortcut,
} from "./shortcuts.ts";
import { pasteTerminalImage } from "./terminal-image-paste.ts";
import { preferredGrid, type ViewerConnection } from "./terminal-session-types.ts";
import {
  clipboardEventImage,
  clipboardFailure,
  userTerminalClipboard,
} from "./user-terminal-clipboard.ts";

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
    reportImage,
  }: {
    target: string;
    active: boolean;
    inputEnabled: boolean;
    report: (message: string) => void;
    reportImage: (message: string) => void;
  },
) {
  const desktop = useDesktopBridge();
  const [hasSelection, setHasSelection] = useState(false);
  const [modePending, setModePending] = useState(false);
  const clipboard = userTerminalClipboard(desktop);
  const latestPaste = useRef<AbortController | undefined>(undefined);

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
    read: () => Promise<string | Blob>,
    forwardIfText?: KeyboardEvent,
  ) {
    viewer.cancelClipboard?.();
    const operation = new AbortController();
    latestPaste.current = operation;
    reportImage("");
    const { signal } = operation;
    const cancel = () => operation.abort();
    viewer.cancelClipboard = cancel;
    const { terminal, visibilityRevision, inputRevision, control } = viewer;
    const attachment = viewer.hostFeed?.attachmentProof?.();
    const originFocus = document.activeElement;
    const originViewport = viewport.current;
    const listen = { signal };
    viewer.signal.addEventListener("abort", cancel, listen);
    window.addEventListener("blur", cancel, listen);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) cancel();
      },
      listen,
    );
    document.addEventListener(
      "focusin",
      (event) => {
        if (
          event.target instanceof Node &&
          event.target !== originFocus &&
          event.target !== document.body &&
          !viewport.current?.contains(event.target)
        )
          cancel();
      },
      listen,
    );

    function current() {
      const focus = document.activeElement;
      return (
        !signal.aborted &&
        connection.current === viewer &&
        usable(viewer) &&
        viewer.terminal === terminal &&
        viewer.visibilityRevision === visibilityRevision &&
        viewer.inputRevision === inputRevision &&
        viewer.inputMode?.() !== "blocked" &&
        isShortcutTarget("paste", target) &&
        (focus === originFocus || focus === document.body || !!viewport.current?.contains(focus))
      );
    }
    function ownsFeedback() {
      return (
        latestPaste.current === operation &&
        (!connection.current || connection.current === viewer) &&
        viewer.visible &&
        viewer.visibilityRevision === visibilityRevision &&
        originViewport?.isConnected &&
        viewport.current === originViewport &&
        !originViewport.closest("[inert], [hidden]")
      );
    }
    function release() {
      if (viewer.cancelClipboard === cancel) delete viewer.cancelClipboard;
      cancel();
    }
    let image = false;
    try {
      const content = await read();
      if (!current()) return;
      if (typeof content === "string") {
        release();
        if (!forwardIfText) terminal.paste(content);
        else if (
          viewer.hostFeed?.attachmentProof?.() === attachment &&
          viewer.control?.generation === control?.generation
        )
          terminal.tapKey(forwardIfText);
        return;
      }
      image = true;
      const local = viewer.localVt;
      if (!local && (!attachment || !control)) {
        reportImage(terminalImageNotice.unavailable);
        return;
      }
      function prepare() {
        const element = viewport.current;
        if (
          !element ||
          !current() ||
          viewer.hostFeed?.attachmentProof?.() !== attachment ||
          viewer.control?.generation !== control?.generation ||
          viewer.sceneInput ||
          viewer.inputMode?.() === "queue" ||
          terminal.pasteBlocked ||
          !terminal.pasteMode
        )
          return;
        return {
          bracketed: terminal.pasteMode === "bracketed",
          grid: preferredGrid(element, terminal),
        };
      }
      const target = prepare();
      if (!target) {
        reportImage(terminalImageNotice.changed);
        return;
      }
      // 本地呈现路径（SIGO-288）：图片经数据通道交给 Companion 落盘，路径按输入权代次写入。
      const result = local
        ? await local.pasteImage(content, target.bracketed, signal)
        : attachment && control
          ? await pasteTerminalImage(
              viewer.client,
              {
                streamId: control.streamId,
                generation: control.generation,
                visibilityRevision,
                attachment,
              },
              content,
              prepare,
              signal,
            )
          : "unsent";
      if (!ownsFeedback()) return;
      // 完成命令发出后断线可能也会中止当前操作，仍要报告其未知结果。
      if (result === "written") reportImage("");
      else if (result === "unknown") reportImage(terminalImageNotice.unknown);
      else if (!signal.aborted) reportImage(terminalImageNotice.unsent);
    } catch (error) {
      if (signal.aborted || !ownsFeedback()) return;
      if (error instanceof ImagePasteFailure) reportImage(error.message);
      else if (image) reportImage(terminalImageNotice.failed);
      else report(clipboardFailure("paste", !!desktop, "failed"));
    } finally {
      release();
    }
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
      void paste(viewer, () => clipboard.read());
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
    const element = viewport.current;
    const events = new AbortController();
    const listen = { capture: true, signal: events.signal };
    // Windows 的普通 Ctrl+V 保留文本语义。显式终端粘贴键和菜单仍可选图片。
    let ctrlPasteKey: "text" | "terminal" | "handled" | undefined;
    if (desktop) {
      const windows = /Windows/.test(navigator.userAgent);
      element?.addEventListener(
        "keydown",
        (event) => {
          ctrlPasteKey = undefined;
          if (
            event.key.toLowerCase() !== "v" ||
            !event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            event.metaKey
          )
            return;
          const viewer = connection.current;
          if (
            !usable(viewer) ||
            viewer.terminal !== view ||
            !view.hasFocus() ||
            !canRunShortcut(event)
          )
            return;
          const local =
            viewer.client.target.via === "local" && viewer.hostFeed?.isDirect?.() === true;
          if (local) {
            ctrlPasteKey = windows ? "text" : isForwardedHostKey(event) ? "terminal" : undefined;
            return;
          }
          ctrlPasteKey = "handled";
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat || viewer.inputMode?.() === "blocked") return;
          if (!clipboard) return report(clipboardFailure("paste", true, "unavailable"));
          void paste(viewer, () => clipboard.read(), windows ? undefined : event);
        },
        listen,
      );
      const releaseKey = () => {
        ctrlPasteKey = undefined;
      };
      element?.addEventListener("keyup", releaseKey, listen);
      window.addEventListener("blur", releaseKey, listen);
    }
    element?.addEventListener(
      "paste",
      (event) => {
        const viewer = connection.current;
        if (!usable(viewer) || viewer.terminal !== view || !view.hasFocus()) return;
        const key = ctrlPasteKey;
        ctrlPasteKey = undefined;
        if (desktop && (consumeNativePaste(event) || key === "terminal" || key === "handled")) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const text = event.clipboardData?.getData("text/plain") ?? "";
        const image = key === "text" ? undefined : clipboardEventImage(event.clipboardData);
        // 桌面原生事件可能只有文本，复制的文件引用由 Electron 的系统剪贴板读取。
        const readNative = !!desktop && !!clipboard && event.isTrusted && key !== "text" && !image;
        if (!image && !readNative) return;
        event.preventDefault();
        event.stopPropagation();
        if (view.pasteBlocked) return report(pasteReason[view.pasteBlocked]);
        void paste(viewer, () =>
          image ? Promise.resolve(image) : (clipboard?.read() ?? Promise.resolve(text)),
        );
      },
      listen,
    );
    return () => {
      events.abort();
      const viewer = connection.current;
      if (viewer?.terminal === view) viewer.cancelClipboard?.();
      stopMode();
      stopPaste();
      stopSelection();
    };
  }

  return attach;
}
