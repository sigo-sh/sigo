import type { TerminalView } from "@sigo/terminal-view";
import { useRef, useState } from "react";

import { Button } from "../../ui/index.ts";
import {
  TerminalViewport,
  type TerminalViewportMode,
  type TerminalViewportState,
} from "./terminal-viewport.ts";

/** 终端实例和 DOM 交给视口管理器；React 只呈现显示模式与回到最新的操作。 */
export function useTerminalViewport(hasKeyboardToolbar: boolean) {
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const manager = useRef<TerminalViewport | null>(null);
  const mode = useRef<TerminalViewportMode>("fit");
  const [state, setState] = useState<TerminalViewportState>({
    original: false,
    scaled: false,
    reviewing: false,
    historyScrollBlocked: undefined,
  });

  function attach(terminal: TerminalView) {
    manager.current?.dispose();
    if (!viewport.current || !host.current) return;
    const current = new TerminalViewport(
      viewport.current,
      host.current,
      terminal,
      mode.current,
      setState,
    );
    manager.current = current;
    return () => {
      current.dispose();
      if (manager.current === current) manager.current = null;
    };
  }

  function toggle() {
    mode.current = mode.current === "fit" ? "original" : "fit";
    manager.current?.setMode(mode.current);
  }

  const reason = state.historyScrollBlocked;
  const historyNotice =
    reason === "mode-sync"
      ? "正在同步终端模式，暂不能回看历史或粘贴。"
      : reason === "unknown-keyboard"
        ? "等待终端同步键盘模式，暂不能回看历史。"
        : reason === "enhanced-keyboard"
          ? "程序正在处理滚动，暂不能回看历史。"
          : undefined;
  const controls = (
    <div
      className={`pointer-events-none absolute inset-x-0 z-10 flex justify-end gap-2 px-4 ${hasKeyboardToolbar ? "bottom-8" : "bottom-2"}`}
    >
      {historyNotice && (
        <p
          role="status"
          className="self-center rounded-control bg-surface-card px-2 text-body-sm text-fg-muted"
        >
          {historyNotice}
        </p>
      )}
      {state.reviewing && (
        <Button
          className="pointer-events-auto"
          size="small"
          onClick={() => manager.current?.latest()}
        >
          回到最新
        </Button>
      )}
      {(state.scaled || state.original) && (
        <Button
          className="pointer-events-auto"
          size="small"
          aria-pressed={state.original}
          title="只调整本地显示，不改变终端尺寸；Shift＋滚轮平移画面"
          onClick={toggle}
        >
          {state.original ? "完整画面" : "原字号"}
        </Button>
      )}
    </div>
  );
  return { host, viewport, attach, controls };
}
