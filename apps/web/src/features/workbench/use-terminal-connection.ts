// 终端观察窗格的连接副作用（SIGO-179 / SIGO-181）：一个 effect 建会话，另两个跟随可见性与画布保留策略。
// 组件只拿会话引用，业务在 terminal-session.ts。
import type { ControlHolder, TerminalGrid, TerminalReference } from "@sigo/terminals/contract";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import type { TakeoverNotice, ViewerConnection, ViewStatus } from "./terminal-session-types.ts";
import { startTerminalSession, type TerminalSession } from "./terminal-session.ts";
import type { AttachTerminalViewport } from "./terminal-viewport.ts";
import { SpaceSwitchContext } from "./use-space-switch.ts";
import { WindowSceneContext } from "./window-scene.ts";

export interface TerminalConnectionOptions {
  client: EnvironmentClient;
  reference: TerminalReference;
  host: RefObject<HTMLDivElement | null>;
  viewport: RefObject<HTMLDivElement | null>;
  connection: RefObject<ViewerConnection | null>;
  visible: boolean;
  preparing: boolean;
  coreLost: boolean;
  companionRestarts?: number | undefined;
  recovery: boolean;
  retainCanvas: boolean;
  fontSize: number;
  fontFamily: string;
  exited: boolean;
  attempt: number;
  historyKey: string | undefined;
  viewportKey: string | undefined;
  setAttempt: Dispatch<SetStateAction<number>>;
  setStatus: (status: ViewStatus) => void;
  setGrid: (grid: TerminalGrid | undefined) => void;
  setError: Dispatch<SetStateAction<string>>;
  setUndelivered: Dispatch<SetStateAction<string | undefined>>;
  setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  setRecoveryGated?: ((gated: boolean) => void) | undefined;
  reportViewers: (viewers: readonly ControlHolder[]) => void;
  onFrame?: ((at: number) => void) | undefined;
  attachViewport: AttachTerminalViewport;
  onConnectionEnd: () => void;
  discardHidden: (() => void) | undefined;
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
    coreLost,
    companionRestarts = 0,
    recovery,
    retainCanvas,
    fontSize,
    fontFamily,
    exited,
    attempt,
    historyKey,
    viewportKey,
    setAttempt,
    setStatus,
    setGrid,
    setError,
    setUndelivered,
    setNotice,
    setRecoveryGated,
    reportViewers,
    onFrame,
    attachViewport,
    onConnectionEnd,
    discardHidden,
  } = options;
  const { environmentId, coreId, address } = reference;
  const scene = useContext(SpaceSwitchContext);
  const windowScene = useContext(WindowSceneContext);
  const session = useRef<TerminalSession | null>(null);

  const preparationAtMount = useEffectEvent(() => preparing);
  const visibilityAtMount = useEffectEvent(() => visible);
  const coreLostNow = useEffectEvent(() => coreLost);
  const recoveryAtMount = useEffectEvent(() => recovery);
  const onFrameNow = useEffectEvent((at: number) => onFrame?.(at));
  const retainCanvasAtMount = useEffectEvent(() => retainCanvas);
  const fontSizeAtMount = useEffectEvent(() => fontSize);
  const fontFamilyAtMount = useEffectEvent(() => fontFamily);
  const exitedAtMount = useEffectEvent(() => exited);
  const discardHiddenNow = useEffectEvent(() => discardHidden);
  useEffect(() => {
    connection.current?.terminal?.setRetainCanvas(retainCanvas);
  }, [connection, retainCanvas]);

  // 连接与输入（SIGO-179 / SIGO-180）：建连接对象、挂视图、订阅 Host 与 Companion 的控制事件。
  useEffect(() => {
    if (!host.current || exitedAtMount()) return;
    const current = startTerminalSession({
      client,
      scene,
      windowScene,
      reference: { environmentId, coreId, address },
      viewportKey,
      historyKey,
      host: () => host.current,
      viewport: () => viewport.current,
      connection,
      visible: () => visibilityAtMount(),
      preparing: () => preparationAtMount(),
      coreLost: () => coreLostNow(),
      recovery: recoveryAtMount(),
      retainCanvas: () => retainCanvasAtMount(),
      fontSize: () => fontSizeAtMount(),
      fontFamily: () => fontFamilyAtMount(),
      setAttempt,
      setStatus,
      setGrid,
      setError,
      setUndelivered,
      setNotice,
      setRecoveryGated,
      reportViewers,
      onFrame: (at) => onFrameNow(at),
      attachViewport,
      onConnectionEnd,
      ...(discardHiddenNow() && { discardHidden: () => discardHiddenNow() }),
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
    scene,
    windowScene,
    environmentId,
    coreId,
    address,
    attempt,
    onConnectionEnd,
    historyKey,
    viewportKey,
    host,
    viewport,
    connection,
    setAttempt,
    setStatus,
    setGrid,
    setError,
    setUndelivered,
    setNotice,
    setRecoveryGated,
  ]);

  // 可见性：隐藏时暂停推帧、退出输入；显示时恢复（会话自己同步到 Companion）。
  const applyVisibility = useEffectEvent(() => session.current?.applyVisibility());
  useLayoutEffect(() => {
    applyVisibility();
  }, [visible, preparing]);

  const applyCoreLost = useEffectEvent(() => session.current?.applyCoreLost());
  useLayoutEffect(() => {
    applyCoreLost();
  }, [coreLost]);

  const applyCompanionRestart = useEffectEvent(() => session.current?.applyCompanionRestart());
  useEffect(() => {
    if (companionRestarts > 0) applyCompanionRestart();
  }, [companionRestarts]);

  return session;
}
