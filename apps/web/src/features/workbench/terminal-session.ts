// 终端观察窗格的连接生命周期：建连接对象，在主区（或单个终端页）的单画布上开渲染器，把终端挂到数据通道上
// （ADR-0028，local-vt-link.ts），处理可见性与字体变更。本机电脑与经中继的远程电脑同一条路径。
import type { ControlHolder, TerminalGrid, TerminalReference } from "@sigo/terminals/contract";
import type { Dispatch, SetStateAction } from "react";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import { relayRecordsOffer } from "../environment/relay-records.ts";
import { localPresentationAvailable } from "./local-vt/local-channel.ts";
import { observeLocalVt } from "./local-vt/local-vt-link.ts";
import { remoteMountPolicy } from "./local-vt/remote-mounts.ts";
import { registerPaneInputSuspension } from "./pane-requests.ts";
import { sceneTiming } from "./scene-timing.ts";
import {
  TerminalPresentationUnavailable,
  TerminalRendererUnavailable,
  type TakeoverNotice,
  type ViewerConnection,
  type ViewStatus,
} from "./terminal-session-types.ts";
import { terminalFontReady } from "./terminal-surface.ts";
import type { AttachTerminalViewport } from "./terminal-viewport.ts";
import { canvasStageFor } from "./use-canvas-stage.ts";
import type { WindowSceneHandoff } from "./window-scene.ts";

export interface TerminalSessionPorts {
  client: EnvironmentClient;
  windowScene: WindowSceneHandoff | undefined;
  reference: TerminalReference;
  /** 内层画面容器（`[hidden]` 判断与视图挂载用）。 */
  host(): HTMLDivElement | null;
  /** 视图挂上后交给原生滚动视口（SIGO-195）。 */
  attachViewport: AttachTerminalViewport;
  /** 外层视口（尺寸与滚动位置）。 */
  viewport(): HTMLDivElement | null;
  connection: { current: ViewerConnection | null };
  visible(): boolean;
  preparing(): boolean;
  /** 依赖的 core 或机器目标此刻失联（SIGO-257/259）：暂停输入，画面留着最后一帧。 */
  coreLost(): boolean;
  /** 失联恢复后的自动重附着（SIGO-257）：沿用接管仲裁，不抢别的设备持有的输入权。 */
  recovery: boolean;
  fontSize(): number;
  fontFamily(): string;
  setAttempt: Dispatch<SetStateAction<number>>;
  setStatus(status: ViewStatus): void;
  setGrid(grid: TerminalGrid | undefined): void;
  setError: Dispatch<SetStateAction<string>>;
  setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  /** 恢复门控（SIGO-257）：新首帧与本次输入权就绪前为 true。 */
  setRecoveryGated?: ((gated: boolean) => void) | undefined;
  reportViewers(viewers: readonly ControlHolder[]): void;
  /** 每画出一屏新画面时上报（core 失联横幅显示最后一帧的时间）。 */
  onFrame?: ((at: number) => void) | undefined;
  onConnectionEnd(): void;
}

/** 活着的连接：可见性、失联暂停与字体变更由窗格驱动，卸载时 dispose。 */
export interface TerminalSession {
  applyVisibility(): void;
  /** core 或机器目标失联：撤掉焦点与未提交的输入（输入层按 `coreLost` 暂停）。 */
  applyCoreLost(): void;
  applyFont(): void;
  /** 让终端程序整屏重画；没有输入权时返回 false。 */
  redraw(): boolean;
  /** 此刻能否重绘（持有输入权且可见）。 */
  canRedraw(): boolean;
  dispose(): void;
}

export function startTerminalSession(ports: TerminalSessionPorts): TerminalSession {
  const hostElement = ports.host();
  const inputViewport = ports.viewport();
  if (!hostElement || !inputViewport)
    return {
      applyVisibility() {},
      applyCoreLost() {},
      applyFont() {},
      redraw: () => false,
      canRedraw: () => false,
      dispose() {},
    };
  const { client, reference, connection } = ports;
  const controller = new AbortController();
  const { signal } = controller;
  const viewer: ViewerConnection = {
    client,
    signal,
    visible: ports.visible(),
    preparing: ports.preparing(),
    visibilityRevision: 0,
    disconnect: endConnection,
  };
  connection.current = viewer;
  let releaseRenderer: (() => void) | undefined;

  /** 作废还没提交的输入（组字、待贴的图片）。 */
  function discardInput() {
    viewer.cancelClipboard?.();
    viewer.inputRevision = (viewer.inputRevision ?? 0) + 1;
    viewer.terminal?.cancelComposition();
  }
  const stopInputSuspension = registerPaneInputSuspension(inputViewport, () => {
    viewer.terminal?.cancelComposition();
    viewer.terminal?.blur();
    discardInput();
  });
  signal.addEventListener("abort", stopInputSuspension, { once: true });
  // 窗口交接进行中（换电脑、换页面）：撤掉焦点与未提交的输入。
  const windowScene = ports.windowScene;
  let blocked = windowScene?.blocksInput() ?? false;
  const stopWindow = windowScene?.subscribe(() => {
    const next = windowScene.blocksInput();
    if (next && !blocked) {
      viewer.terminal?.cancelComposition();
      viewer.terminal?.blur();
      discardInput();
    }
    blocked = next;
  });
  if (stopWindow) signal.addEventListener("abort", stopWindow, { once: true });

  function endConnection() {
    controller.abort();
    ports.reportViewers([]);
    ports.onConnectionEnd();
  }

  function expireHidden() {
    viewer.reconnectOnShow = true;
  }

  async function observe(element: HTMLDivElement) {
    const fontStarted = performance.now();
    await terminalFontReady();
    sceneTiming(element, "font-ready", fontStarted);
    if (signal.aborted) return;
    if (!localPresentationAvailable()) throw new TerminalPresentationUnavailable();
    const fail = (message: string) => {
      if (signal.aborted) return;
      ports.setError(message);
      ports.setStatus("error");
      endConnection();
      releaseRenderer?.();
    };
    // 窗格画在所在主区（或单个终端页）的单画布上（SIGO-286）。
    const stage = await canvasStageFor(element);
    if (signal.aborted) return;
    if (!stage) throw new TerminalRendererUnavailable();
    const renderer = stage.surface.createRenderer({
      report: false,
      onEvent(event) {
        if (event.kind === "error") fail(`Terminal renderer error: ${event.message}`);
        if (event.kind === "unavailable") fail(`Terminal renderer unavailable: ${event.reason}`);
      },
    });
    releaseRenderer = await observeLocalVt(element, renderer, {
      stage,
      viewer,
      signal,
      reference,
      viewport: () => ports.viewport(),
      host: () => ports.host(),
      fontSize: () => ports.fontSize(),
      attachViewport: ports.attachViewport,
      setGrid: (grid) => ports.setGrid(grid),
      setStatus: (status) => ports.setStatus(status),
      setError: (update) => ports.setError(update),
      setNotice: (update) => ports.setNotice(update),
      reportViewers: (viewers) => ports.reportViewers(viewers),
      inputPaused: () => ports.coreLost(),
      recovery: ports.recovery,
      setRecoveryGated: (gated) => ports.setRecoveryGated?.(gated),
      onFrame: (at) => ports.onFrame?.(at),
      expireHidden,
      remote:
        client.target.via === "relay"
          ? {
              policy: remoteMountPolicy(reference.environmentId),
              link: () => relayRecordsOffer(client),
              dropped: () => ports.onConnectionEnd(),
            }
          : undefined,
    });
  }

  function applyVisibility() {
    if (connection.current !== viewer) return;
    const visible = ports.visible();
    const preparing = ports.preparing();
    if (viewer.visible === visible && !!viewer.preparing === preparing) return;
    viewer.preparing = preparing;
    if (visible && viewer.reconnectOnShow) {
      ports.setStatus("connecting");
      ports.setAttempt((current) => current + 1);
      return;
    }
    if (signal.aborted) return;
    const leaving = viewer.visible && !visible;
    if (leaving) {
      viewer.terminal?.cancelComposition();
      viewer.terminal?.blur();
    }
    if (viewer.visible !== visible) viewer.visibilityRevision += 1;
    viewer.visible = visible;
    if (leaving) discardInput();
    viewer.terminal?.setVisible(visible || preparing);
    viewer.localVt?.visibilityChanged(visible);
    if (!visible) ports.reportViewers([]);
  }

  function applyCoreLost() {
    if (connection.current !== viewer || !ports.coreLost()) return;
    viewer.terminal?.cancelComposition();
    viewer.terminal?.blur();
    discardInput();
  }

  /** 字体和字号就地改视图；行列由舞台按新字宽重排（布局引擎 onGrid）。 */
  function applyFont() {
    if (connection.current !== viewer) return;
    const terminal = viewer.terminal;
    if ((!ports.visible() && !ports.preparing()) || !terminal) return;
    terminal.setAppearance({ fontSize: ports.fontSize(), fontFamily: ports.fontFamily() });
    viewer.localVt?.cellChanged();
  }

  void observe(hostElement).catch((error: unknown) => {
    if (signal.aborted) return;
    // 渲染器或跨源隔离不可用：说清原因，不让人以为是电脑离线。
    if (
      error instanceof TerminalRendererUnavailable ||
      error instanceof TerminalPresentationUnavailable
    )
      ports.setError(error.message);
    if (!viewer.visible) expireHidden();
    ports.setStatus("error");
    endConnection();
  });

  return {
    applyVisibility,
    applyCoreLost,
    applyFont,
    redraw: () => viewer.localVt?.redraw() ?? false,
    canRedraw: () => viewer.localVt?.canRedraw() ?? false,
    dispose() {
      viewer.terminal?.cancelComposition();
      viewer.terminal?.blur();
      controller.abort();
      ports.reportViewers([]);
      connection.current = null;
      viewer.terminal?.dispose();
      releaseRenderer?.();
      hostElement.replaceChildren();
    },
  };
}
