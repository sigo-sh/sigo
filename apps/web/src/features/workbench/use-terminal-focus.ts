// 终端观察窗格的焦点接力：单个终端页打开即聚焦，布局窗格在主区请求时聚焦。两个来源各一个 effect。
import type { TerminalReference } from "@sigo/terminals/contract";
import type { RefObject } from "react";
import { useEffect, useEffectEvent } from "react";

import { useDesktopFocus } from "../desktop/desktop-focus.ts";
import { settlePaneFocus, usePaneFocusRequest } from "./pane-requests.ts";
import type { PanePosition } from "./workspace-position.ts";

export interface TerminalFocusOptions {
  reference: TerminalReference;
  viewportKey: string | undefined;
  viewport: RefObject<HTMLDivElement | null>;
  pane: PanePosition | undefined;
  viewing: boolean;
  visible: boolean;
  enterInput: () => void;
}

export function useTerminalFocus(options: TerminalFocusOptions) {
  const { reference, viewportKey, viewport, pane, viewing, visible, enterInput } = options;
  const focusHandlers = useDesktopFocus(reference, !viewportKey);
  const paneFocus = usePaneFocusRequest(reference, pane);
  const focusRequested = paneFocus !== undefined;

  // 直达和重连时，焦点仍在页面根上才交给视口；导航或快捷键已经指定的焦点继续保留。
  const focusStandalone = useEffectEvent(() => {
    const active = document.activeElement;
    const element = viewport.current;
    if (!element || !element.clientWidth || !element.clientHeight) return false;
    if (active && active !== document.body) return true;
    element.focus({ preventScroll: true });
    return element.contains(document.activeElement);
  });
  // 视口在画面出来前是隐藏的（聚焦不上），焦点请求留到开始查看后再兑现。
  useEffect(() => {
    const element = viewport.current;
    if (viewportKey || !viewing || !visible || !element || focusStandalone()) return;
    const observer = new ResizeObserver(() => {
      if (focusStandalone()) observer.disconnect();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewport, viewportKey, viewing, visible]);

  // 主区请这个窗格拿焦点（新建出来的窗格、弹窗取消后交还）：聚焦终端视口，撤掉请求。
  const focusPane = useEffectEvent(() => {
    if (!paneFocus) return;
    const output = viewport.current;
    const anchor = paneFocus.navigation?.target;
    const stillOwnsFocus =
      !anchor || (anchor === document.activeElement && anchor.contains(output));
    if (stillOwnsFocus) {
      output?.focus({ preventScroll: true });
      if (!output?.contains(document.activeElement)) return;
      if (paneFocus.input) enterInput();
    }
    settlePaneFocus(paneFocus);
  });
  useEffect(() => {
    if (paneFocus && viewing && visible) focusPane();
  }, [paneFocus, viewing, visible]);

  return { focusHandlers, focusRequested };
}
