import { useRef, useState } from "react";

import { Button } from "../../ui/index.ts";
import { useShortcut } from "./shortcuts.ts";
import {
  TerminalViewport,
  type AttachTerminalViewport,
  type HistoryScrollAction,
  type TerminalViewportMode,
  type TerminalViewportState,
} from "./terminal-viewport.ts";

/** 终端实例和 DOM 交给视口管理器；React 只呈现显示模式与回到最新的操作。 */
export function useTerminalViewport(
  hasKeyboardToolbar: boolean,
  registered: boolean,
  target: string,
) {
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const manager = useRef<TerminalViewport | null>(null);
  const fittedScale = useRef<number>(undefined);
  const [state, setState] = useState<TerminalViewportState>({
    original: true,
    canFit: false,
    reviewing: false,
    historyScrollBlocked: undefined,
    canScrollUp: false,
    canScrollDown: false,
  });

  function scroll(action: HistoryScrollAction) {
    const current = manager.current;
    return current ? current.scrollHistory(action) : false;
  }
  function availableNow(action: HistoryScrollAction) {
    return manager.current?.canScrollHistory(action) ?? false;
  }

  const up = { registered, target, available: state.canScrollUp };
  const down = { registered, target, available: state.canScrollDown };
  useShortcut("scroll-page-up", () => scroll("scroll-page-up"), {
    ...up,
    availableNow: () => availableNow("scroll-page-up"),
  });
  useShortcut("scroll-page-down", () => scroll("scroll-page-down"), {
    ...down,
    availableNow: () => availableNow("scroll-page-down"),
  });
  useShortcut("scroll-top", () => scroll("scroll-top"), {
    ...up,
    availableNow: () => availableNow("scroll-top"),
  });
  useShortcut("scroll-bottom", () => scroll("scroll-bottom"), {
    ...down,
    availableNow: () => availableNow("scroll-bottom"),
  });

  const attach: AttachTerminalViewport = (terminal, historyRows, ownsGrid) => {
    manager.current?.dispose();
    if (!viewport.current || !host.current) return;
    const current = new TerminalViewport(
      viewport.current,
      host.current,
      terminal,
      fittedScale.current,
      setState,
      historyRows,
      ownsGrid,
    );
    manager.current = current;
    return {
      rememberReflow: (cols) => current.rememberReflow(cols),
      commitGrid(original) {
        if (original) fittedScale.current = current.setMode("original");
        else current.commitGrid();
      },
      dispose() {
        current.dispose();
        if (manager.current === current) manager.current = null;
      },
    };
  };

  function selectMode(mode: TerminalViewportMode) {
    fittedScale.current = manager.current?.setMode(mode);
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
      {(state.canFit || !state.original) && (
        <Button
          className="pointer-events-auto"
          size="small"
          aria-pressed={!state.original}
          title="只调整本地显示，不改变终端尺寸；Shift＋滚轮平移画面"
          onClick={() => selectMode("fit")}
        >
          完整画面
        </Button>
      )}
      {!state.original && (
        <Button className="pointer-events-auto" size="small" onClick={() => selectMode("original")}>
          原字号
        </Button>
      )}
    </div>
  );
  return { host, viewport, attach, controls };
}
