// 终端观察窗格的连接副作用：一个 effect 建会话，另一个跟随可见性。
// 组件只拿会话引用，业务在 terminal-session.ts。
import type { ControlHolder, TerminalGrid, TerminalReference } from "@sigo/terminals/contract";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import type { TakeoverNotice, ViewerConnection, ViewStatus } from "./terminal-session-types.ts";
import { startTerminalSession, type TerminalSession } from "./terminal-session.ts";
import type { AttachTerminalViewport } from "./terminal-viewport.ts";
import { WindowSceneContext } from "./window-scene.ts";

export interface TerminalConnectionOptions {
  client: EnvironmentClient;
  reference: TerminalReference;
  host: RefObject<HTMLDivElement | null>;
  viewport: RefObject<HTMLDivElement | null>;
  connection: RefObject<ViewerConnection | null>;
  visible: boolean;
  preparing: boolean;
  fontSize: number;
  fontFamily: string;
  exited: boolean;
  attempt: number;
  setAttempt: Dispatch<SetStateAction<number>>;
  setStatus: (status: ViewStatus) => void;
  setGrid: (grid: TerminalGrid | undefined) => void;
  setError: Dispatch<SetStateAction<string>>;
  setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  reportViewers: (viewers: readonly ControlHolder[]) => void;
  attachViewport: AttachTerminalViewport;
  onConnectionEnd: () => void;
}

export function useTerminalConnection(
  options: TerminalConnectionOptions,
): RefObject<TerminalSession | null> {
  const {
    client,
    reference,
    host,
    viewport,
    connection,
    visible,
    preparing,
    fontSize,
    fontFamily,
    exited,
    attempt,
    setAttempt,
    setStatus,
    setGrid,
    setError,
    setNotice,
    reportViewers,
    attachViewport,
    onConnectionEnd,
  } = options;
  const { environmentId, coreId, address } = reference;
  const windowScene = useContext(WindowSceneContext);
  const session = useRef<TerminalSession | null>(null);

  const preparationAtMount = useEffectEvent(() => preparing);
  const visibilityAtMount = useEffectEvent(() => visible);
  const fontSizeAtMount = useEffectEvent(() => fontSize);
  const fontFamilyAtMount = useEffectEvent(() => fontFamily);
  const exitedAtMount = useEffectEvent(() => exited);

  // 连接与输入：建连接对象、挂视图、挂上数据通道（ADR-0028）。
  useEffect(() => {
    if (!host.current || exitedAtMount()) return;
    const current = startTerminalSession({
      client,
      windowScene,
      reference: { environmentId, coreId, address },
      host: () => host.current,
      viewport: () => viewport.current,
      connection,
      visible: () => visibilityAtMount(),
      preparing: () => preparationAtMount(),
      fontSize: () => fontSizeAtMount(),
      fontFamily: () => fontFamilyAtMount(),
      setAttempt,
      setStatus,
      setGrid,
      setError,
      setNotice,
      reportViewers,
      attachViewport,
      onConnectionEnd,
    });
    session.current = current;
    return () => {
      session.current = null;
      current.dispose();
    };
    // Effect Event 按 React 约定不进依赖；放进依赖会让连接在每次渲染后重建（实测 638 次订阅）。
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reportViewers 是 Effect Event，不参与重跑
  }, [
    client,
    windowScene,
    environmentId,
    coreId,
    address,
    attempt,
    onConnectionEnd,
    host,
    viewport,
    connection,
    setAttempt,
    setStatus,
    setGrid,
    setError,
    setNotice,
  ]);

  // 可见性：隐藏时退出输入；显示时获得注意（会话经数据通道接管）。
  const applyVisibility = useEffectEvent(() => session.current?.applyVisibility());
  useLayoutEffect(() => {
    applyVisibility();
  }, [visible, preparing]);

  return session;
}
