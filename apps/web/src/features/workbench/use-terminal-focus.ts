// 终端观察窗格的焦点接力：单个终端页打开即聚焦，布局窗格在主区请求时聚焦。两个来源各一个 effect。
import type { TerminalReference } from "@sigo/terminals/contract";
import type { RefObject } from "react";
import { useEffect, useEffectEvent } from "react";

import { useDesktopFocus } from "../desktop/desktop-focus.ts";
import {
  settlePaneFocus,
  settleTerminalFocus,
  usePaneFocusRequest,
  useTerminalFocusRequest,
} from "./pane-requests.ts";
import type { PanePosition } from "./workspace-position.ts";

export interface TerminalFocusOptions {
  reference: TerminalReference;
  viewportKey: string | undefined;
  viewport: RefObject<HTMLDivElement | null>;
  pane: PanePosition | undefined;
  viewing: boolean;
  visible: boolean;
  focusInput: () => void;
}

export function useTerminalFocus(options: TerminalFocusOptions) {
  const { reference, viewportKey, viewport, pane, viewing, visible } = options;
  const focusHandlers = useDesktopFocus(reference, !viewportKey);
  const request = usePaneFocusRequest(reference, pane);
  const focusRequested = request !== undefined;
  const focusInput = useEffectEvent(options.focusInput);

  // 单个终端页没有窗格 id：Inbox 点开、⌘K 选中（经 requestTerminalFocus）或直接打开、刷新（焦点在 body 上）时，
  // 挂上后把焦点交给终端视口一次，接着按的键不丢。焦点已在别处（⌘J 落在侧栏条目上）时不抢。
  const terminalFocusRequested = useTerminalFocusRequest(reference) && !viewportKey;
  const focusStandalone = useEffectEvent(() => {
    const active = document.activeElement;
    const element = viewport.current;
    if (!element || !element.clientWidth || !element.clientHeight) return false;
    if (!terminalFocusRequested && active && active !== document.body) return true;
    element.focus({ preventScroll: true });
    if (!element.contains(document.activeElement)) return false;
    settleTerminalFocus(reference);
    return true;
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
  }, [viewport, viewportKey, terminalFocusRequested, viewing, visible]);

  // 主区请这个窗格拿焦点（新建出来的窗格、弹窗取消后交还）：聚焦终端视口，撤掉请求。
  useEffect(() => {
    if (!request || !viewing || !visible) return;
    if (request.target) focusInput();
    else viewport.current?.focus({ preventScroll: true });
    if (viewport.current?.contains(document.activeElement)) settlePaneFocus(request);
  }, [request, viewing, visible, viewport]);

  return { focusHandlers, focusRequested };
}
