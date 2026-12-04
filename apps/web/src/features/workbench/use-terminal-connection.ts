// Connection effects for a terminal observation pane: one effect creates the session, another tracks visibility.
// Components only hold the session ref; logic lives in terminal-session.ts.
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
  /** Staged page (SIGO-344): prepare at pane size while hidden and report the first screen. Read when the session starts and on each report. */
  onFirstScreen?: (() => void) | undefined;
  /** Dependent core or machine target lost (SIGO-257/259): keep the last frame and pause input. */
  coreLost: boolean;
  /** This mount is an automatic reattach after disconnect recovery: follow takeover arbitration without stealing control held by another device (SIGO-257). */
  recovery: boolean;
  fontSize: number;
  fontFamily: string;
  exited: boolean;
  attempt: number;
  setAttempt: Dispatch<SetStateAction<number>>;
  setStatus: (status: ViewStatus) => void;
  setGrid: (grid: TerminalGrid | undefined) => void;
  setError: Dispatch<SetStateAction<string>>;
  setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  /** Recovery gate (SIGO-257): true until the new first frame and current control state are ready. */
  setRecoveryGated?: ((gated: boolean) => void) | undefined;
  reportViewers: (viewers: readonly ControlHolder[]) => void;
  /** Report timestamp whenever a new frame renders (shown by the disconnect banner as the last frame time). */
  onFrame?: ((at: number) => void) | undefined;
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
    onFirstScreen,
    coreLost,
    recovery,
    fontSize,
    fontFamily,
    exited,
    attempt,
    setAttempt,
    setStatus,
    setGrid,
    setError,
    setNotice,
    setRecoveryGated,
    reportViewers,
    onFrame,
    attachViewport,
    onConnectionEnd,
  } = options;
  const { environmentId, coreId, address } = reference;
  const windowScene = useContext(WindowSceneContext);
  const session = useRef<TerminalSession | null>(null);

  const preparationAtMount = useEffectEvent(() => preparing);
  const stagedNow = useEffectEvent(() => onFirstScreen !== undefined);
  const firstScreenNow = useEffectEvent(() => onFirstScreen?.());
  const visibilityAtMount = useEffectEvent(() => visible);
  const coreLostNow = useEffectEvent(() => coreLost);
  const recoveryAtMount = useEffectEvent(() => recovery);
  const recoveryGatedNow = useEffectEvent((gated: boolean) => setRecoveryGated?.(gated));
  const onFrameNow = useEffectEvent((at: number) => onFrame?.(at));
  const fontSizeAtMount = useEffectEvent(() => fontSize);
  const fontFamilyAtMount = useEffectEvent(() => fontFamily);
  const exitedAtMount = useEffectEvent(() => exited);

  // Connection and input: build connection object, attach viewport, and wire data channel (ADR-0028).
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
      staged: () => stagedNow(),
      onFirstScreen: () => firstScreenNow(),
      coreLost: () => coreLostNow(),
      recovery: recoveryAtMount(),
      fontSize: () => fontSizeAtMount(),
      fontFamily: () => fontFamilyAtMount(),
      setAttempt,
      setStatus,
      setGrid,
      setError,
      setNotice,
      setRecoveryGated: (gated) => recoveryGatedNow(gated),
      reportViewers,
      onFrame: (at) => onFrameNow(at),
      attachViewport,
      onConnectionEnd,
    });
    session.current = current;
    return () => {
      session.current = null;
      current.dispose();
    };
    // Effect Events are excluded from deps per React rules; including them rebuilds the connection every render (638 subscriptions observed).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reportViewers is an Effect Event and must not retrigger this effect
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

  // Visibility: exit input when hidden; gain attention when shown (session takes control over the data channel).
  const applyVisibility = useEffectEvent(() => session.current?.applyVisibility());
  useLayoutEffect(() => {
    applyVisibility();
  }, [visible, preparing]);

  // Core or machine target lost: drop focus and pending input (parent remounts via key upon recovery).
  const applyCoreLost = useEffectEvent(() => session.current?.applyCoreLost());
  useEffect(() => {
    applyCoreLost();
  }, [coreLost]);

  return session;
}
