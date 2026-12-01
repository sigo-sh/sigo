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

export interface TerminalFocusOptions {
  reference: TerminalReference;
  viewportKey: string | undefined;
  viewport: RefObject<HTMLDivElement | null>;
  paneId: string | undefined;
  viewing: boolean;
  visible: boolean;
  enterInput: () => void;
}

export function useTerminalFocus(options: TerminalFocusOptions) {
  const { reference, viewportKey, viewport, paneId, viewing, visible, enterInput } = options;
  const focusHandlers = useDesktopFocus(reference, !viewportKey);
  const paneFocus = usePaneFocusRequest(paneId);
  const focusRequested = paneFocus !== undefined;

  // 单个终端页没有窗格 id：Inbox 点开、⌘K 选中（经 requestTerminalFocus）或直接打开、刷新（焦点在 body 上）时，
  // 挂上后把焦点交给终端视口一次，接着按的键不丢。焦点已在别处（⌘J 落在侧栏条目上）时不抢。
  const terminalFocusRequested = useTerminalFocusRequest(reference) && !viewportKey;
  const focusStandalone = useEffectEvent(() => {
    const active = document.activeElement;
    if (!terminalFocusRequested && active && active !== document.body) return;
    viewport.current?.focus({ preventScroll: true });
    settleTerminalFocus(reference);
  });
  // 视口在画面出来前是隐藏的（聚焦不上），焦点请求留到开始查看后再兑现。
  useEffect(() => {
    if (!viewportKey && viewing) focusStandalone();
  }, [viewportKey, terminalFocusRequested, viewing]);

  // 主区请这个窗格拿焦点（新建出来的窗格、弹窗取消后交还）：聚焦终端视口，撤掉请求。
  const focusPane = useEffectEvent(() => {
    if (!paneFocus) return;
    const output = viewport.current;
    const anchor = paneFocus.navigation?.target;
    const stillOwnsFocus =
      !anchor || (anchor === document.activeElement && anchor.contains(output));
    if (stillOwnsFocus) {
      output?.focus({ preventScroll: true });
      if (paneFocus.input) enterInput();
    }
    settlePaneFocus(paneFocus);
  });
  useEffect(() => {
    if (paneFocus && viewing && visible) focusPane();
  }, [paneFocus, viewing, visible]);

  return { focusHandlers, focusRequested };
}
