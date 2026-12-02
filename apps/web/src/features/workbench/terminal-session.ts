import type { TerminalView } from "@sigo/terminal-view";
import type { ControlHolder, TerminalGrid, TerminalReference } from "@sigo/terminals/contract";
import { HTTPError } from "ky";
import type { Dispatch, SetStateAction } from "react";

import { latencyTracer } from "../dev-hud/dev-hud-runtime.ts";
import {
  setTerminalVisibility,
  terminalEvents,
  type EnvironmentClient,
} from "../environment/environment-api.ts";
import { relayRecordsOffer } from "../environment/relay-records.ts";
import { remoteScreenPort, ScreenProtocolMismatch } from "../environment/screen-channel.ts";
import { TerminalObservationError } from "../environment/terminal-observation-channel.ts";
import {
  readViewportPreference,
  saveViewportPreference,
} from "../settings/viewport-preferences.ts";
import { noteMainProcessOutput, terminalRoute } from "./host-terminal.ts";
import { localPresentationRoute } from "./local-vt/local-channel.ts";
import { observeLocalVt } from "./local-vt/local-vt-link.ts";
import { remoteMountPolicy } from "./local-vt/remote-mounts.ts";
import { paneInputPaused, registerPaneInputSuspension } from "./pane-requests.ts";
import { allowScenePaneCanvas, sceneBudgetMessage } from "./scene-resources.ts";
// 终端观察窗格的连接生命周期（SIGO-179 / SIGO-181）：建连接对象、挂视图、订阅 Host 差分帧与控制事件，
// 处理可见性、尺寸、滚动位置与配色变更；输入与接管经 terminal-input-flow.ts，共享类型在 terminal-session-types.ts。
import { sceneTiming } from "./scene-timing.ts";
import type { SpaceSwitch } from "./space-switch.ts";
import { observeHostLink } from "./terminal-host-link.ts";
import { InputFlow } from "./terminal-input-flow.ts";
import {
  hostTerminalRenderer,
  TerminalHostUnavailable,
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
  scene: SpaceSwitch | undefined;
  windowScene: WindowSceneHandoff | undefined;
  reference: TerminalReference;
  /** 回看历史位置键；没有时恢复与保存都不做。 */
  historyKey: string | undefined;
  /** 单个终端页没有布局窗格键：可见性上报与事件流按它区分。 */
  viewportKey: string | undefined;
  /** 内层画面容器（`[hidden]` 判断与视图挂载用）。 */
  host(): HTMLDivElement | null;
  /** 视图挂上后交给原生滚动视口（SIGO-195）。 */
  attachViewport: AttachTerminalViewport;
  /** 外层视口（尺寸与滚动位置）。 */
  viewport(): HTMLDivElement | null;
  connection: { current: ViewerConnection | null };
  visible(): boolean;
  preparing(): boolean;
  retainCanvas(): boolean;
  fontSize(): number;
  fontFamily(): string;
  setAttempt: Dispatch<SetStateAction<number>>;
  setStatus(status: ViewStatus): void;
  setGrid(grid: TerminalGrid | undefined): void;
  setError: Dispatch<SetStateAction<string>>;
  setUndelivered: Dispatch<SetStateAction<string | undefined>>;
  setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  reportViewers(viewers: readonly ControlHolder[]): void;
  onConnectionEnd(): void;
  discardHidden?: (() => void) | undefined;
}

/** 活着的连接：可见性与字体变更由窗格驱动，卸载时 dispose。 */
export interface TerminalSession {
  applyVisibility(): void;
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
      applyFont() {},
      redraw: () => false,
      canRedraw: () => false,
      dispose() {},
    };
  const { client, reference, viewportKey, historyKey, connection } = ports;
  const { environmentId, coreId, address } = reference;
  const controller = new AbortController();
  const { signal } = controller;
  const viewer: ViewerConnection = {
    client,
    signal,
    visible: ports.visible(),
    preparing: ports.preparing(),
    visibilityRevision: 0,
    requestedVisibility: !viewportKey && !ports.preparing(),
    disconnect: endConnection,
    observeSize,
    pendingInput: [],
  };
  const scene = ports.scene;
  const panel = hostElement.closest<HTMLElement>("[data-scene-space]");
  const spaceId = panel?.dataset.sceneSpace;
  const tabId = panel?.dataset.sceneTab;
  const windowScene = ports.windowScene;
  const windowBlocked = () => windowScene?.blocksInput();
  const paused = () => paneInputPaused(inputViewport);
  let sizingRequest: AbortSignal | undefined;
  const mode = () =>
    paused() || windowBlocked()
      ? "blocked"
      : scene && spaceId
        ? scene.inputMode(spaceId, tabId)
        : "open";
  viewer.inputMode = mode;
  const canClaim = () =>
    !paused() &&
    (!!sizingRequest ||
      (!windowBlocked() && (!scene || !spaceId || scene.canClaim(spaceId, tabId))));
  viewer.canClaim = canClaim;
  let previous = mode();
  let sizing = false;
  const syncInput = () => {
    const next = mode();
    const claimable = canClaim();
    const lostSizing = sizing && !claimable;
    sizing = claimable && (scene?.snapshot().phase === "published" || !!viewer.sceneInput);
    if (lostSizing) {
      delete viewer.receipt;
      delete viewer.targetGrid;
    }
    if (next === "blocked" && previous !== next) {
      // 仍持有通道时先送出原按键的松开，再废弃未提交的输入。
      viewer.terminal?.cancelComposition();
      viewer.terminal?.blur();
      viewer.host?.releaseUnconfirmed();
    }
    if (lostSizing || (next === "blocked" && previous !== next)) discardInput(lostSizing);
    previous = next;
  };
  function discardInput(release = false, reportUnsent = true) {
    if (viewer.taking || release) {
      viewer.taking?.abort();
      delete viewer.taking;
      viewer.host?.release();
    }
    viewer.cancelClipboard?.();
    viewer.inputRevision = (viewer.inputRevision ?? 0) + 1;
    if (reportUnsent && viewer.pendingInput.length) viewer.sceneUnsent?.();
    if (reportUnsent && client.target.via === "relay") discardPending();
    else for (const { trace } of viewer.pendingInput.splice(0)) latencyTracer().abandon(trace);
    viewer.sceneInput?.cancel();
    viewer.terminal?.cancelComposition();
  }
  const stopInputSuspension = registerPaneInputSuspension(inputViewport, () => {
    viewer.terminal?.cancelComposition();
    viewer.terminal?.blur();
    discardInput(false, false);
    viewer.host?.suspend();
  });
  signal.addEventListener("abort", stopInputSuspension, { once: true });
  const stopSpace = scene?.subscribe(syncInput);
  const stopWindow = windowScene?.subscribe(syncInput);
  viewer.sizeForScene = (request) => {
    if (sizingRequest === request || request.aborted || signal.aborted) return;
    // 只给用户已选中的目标临时开放尺寸接管。输入仍按窗口交接阶段拦截。
    sizingRequest = request;
    syncInput();
    applyVisibility();
    flow.claim(viewer);
    request.addEventListener(
      "abort",
      () => {
        if (sizingRequest !== request) return;
        sizingRequest = undefined;
        syncInput();
        applyVisibility();
      },
      { once: true, signal },
    );
  };
  signal.addEventListener(
    "abort",
    () => {
      stopSpace?.();
      stopWindow?.();
    },
    { once: true },
  );
  connection.current = viewer;
  let restoreHistory = readViewportPreference(historyKey, 0);
  let restoringHistory = false;
  let releaseRenderer: (() => void) | undefined;

  const flow = new InputFlow({
    viewport: () => ports.viewport(),
    panel: () => ports.host(),
    visible: () => ports.visible(),
    setError: ports.setError,
    setUndelivered: ports.setUndelivered,
    setNotice: ports.setNotice,
    syncControl(viewer) {
      ports.reportViewers(viewer.visible ? (viewer.control?.viewers ?? []) : []);
    },
  });

  function discardPending() {
    for (const { trace, value, paste } of viewer.pendingInput.splice(0)) {
      latencyTracer().abandon(trace);
      if (value && !paste) flow.report(viewer, "unsent", value);
    }
  }
  if (client.target.via === "relay")
    signal.addEventListener("abort", discardPending, { once: true });

  // ResizeObserver 在布局完成后给出本帧的最新尺寸；持续拖动时也能逐格重排。
  function resizeToViewport() {
    const container = ports.viewport();
    if (!viewer.visible || !container) return;
    if (viewer.attendOnResize) flow.claim(viewer);
    else flow.resize(viewer, container);
  }

  /**
   * 窗口重新获得焦点、页面回到前台：按本端尺寸接管。只在切换这一下，不轮询；窗格尺寸变化不算
   * （被接手后标题栏下挂提示条也会改窗格高度，算了就会抢回来）。
   */
  function onAttention() {
    flow.claim(viewer);
  }

  function onVisibility() {
    if (document.visibilityState === "visible") onAttention();
  }

  const resizeObserver = new ResizeObserver(resizeToViewport);
  function observeSize(visible: boolean) {
    const container = ports.viewport();
    if (visible && container) {
      resizeObserver.observe(container);
      window.addEventListener("resize", resizeToViewport);
    } else {
      resizeObserver.disconnect();
      window.removeEventListener("resize", resizeToViewport);
    }
  }
  observeSize(viewer.visible);
  // 隐藏的保留视图也挂着：接管时另查窗格可见（claim）。
  window.addEventListener("focus", onAttention);
  document.addEventListener("visibilitychange", onVisibility);

  function endConnection() {
    controller.abort();
    delete viewer.control;
    ports.reportViewers([]);
    ports.onConnectionEnd();
  }

  /** 之前停在回看历史里时，等镜像的历史够长后滚回记住的位置（新输出本身不会把视口拉回底部）。 */
  function restoreHistoryOffset(view: TerminalView) {
    if (!restoreHistory || view.getScroll().scrollbackLength < restoreHistory) return;
    restoringHistory = true;
    try {
      view.scrollTo(restoreHistory);
    } finally {
      restoringHistory = false;
    }
    restoreHistory = 0;
  }

  function rememberHistoryOffset(view: TerminalView) {
    if (!restoreHistory) restoreHistory = view.getScroll().offset;
  }

  /** 用户滚动了回看历史：记住位置；恢复过程中由程序滚动时不算。 */
  function onHistoryScroll(offset: number) {
    if (restoringHistory || restoreHistory) return;
    restoreHistory = 0;
    if (viewer.visible && historyKey) saveViewportPreference(historyKey, offset);
  }

  /** 画面出来了：首帧时进入查看态、恢复滚动位置并按本端尺寸接管。 */
  function painted() {
    if (viewer.painted) return;
    viewer.painted = true;
    ports.setStatus("viewing");
    flow.claim(viewer);
  }

  async function mountScreen(element: HTMLDivElement): Promise<"local" | undefined> {
    const fontStarted = performance.now();
    await terminalFontReady();
    sceneTiming(element, "font-ready", fontStarted);
    if (signal.aborted) return;
    // 本地呈现路径（ADR-0028）：本机电脑（SIGO-285/289）与经中继的远程电脑（SIGO-293）；开关关着时仍走 Host。
    if (await localPresentationRoute()) {
      const reportDraws =
        ports.preparing() || (!!viewportKey && (!!scene || client.target.via === "local"));
      const failLocal = (message: string) => {
        if (signal.aborted) return;
        ports.setError(message);
        ports.setStatus("error");
        endConnection();
        releaseRenderer?.();
      };
      // 主区的窗格画在主区的单画布上（SIGO-286）；单个终端页仍各自一块画布。
      const stage = await canvasStageFor(element);
      const renderer = stage
        ? stage.surface.createRenderer({
            report: reportDraws,
            onEvent(event) {
              if (event.kind === "error") failLocal(`终端渲染器出错：${event.message}`);
              if (event.kind === "unavailable") failLocal(`终端渲染器不可用：${event.reason}`);
            },
          })
        : await hostTerminalRenderer(reportDraws, undefined, failLocal);
      if (signal.aborted) {
        renderer?.dispose();
        return "local";
      }
      if (!renderer) throw new TerminalRendererUnavailable();
      releaseRenderer = await observeLocalVt(element, renderer, {
        stage,
        viewer,
        signal,
        reference,
        viewport: () => ports.viewport(),
        host: () => ports.host(),
        fontSize: () => ports.fontSize(),
        retainCanvas: () => ports.retainCanvas(),
        attachViewport: ports.attachViewport,
        setGrid: (grid) => ports.setGrid(grid),
        setStatus: (status) => ports.setStatus(status),
        setError: (update) => ports.setError(update),
        setNotice: (update) => ports.setNotice(update),
        reportViewers: (viewers) => ports.reportViewers(viewers),
        expireHidden,
        remote:
          client.target.via === "relay"
            ? {
                policy: remoteMountPolicy(environmentId),
                link: () => relayRecordsOffer(client),
              }
            : undefined,
      });
      return "local";
    }
    const route = await terminalRoute(client.target.via === "local", () =>
      remoteScreenPort(client),
    );
    if (signal.aborted) return;
    // 只走 Host（桌面本机 SIGO-183、浏览器与中继 SIGO-189）：Host 不可用时报错，没有带输出的旧链路可退。
    if (route.kind === "unavailable") throw new TerminalHostUnavailable(route.reason);
    const reportDraws =
      ports.preparing() || (!!viewportKey && (!!scene || client.target.via === "local"));
    const viewport = ports.viewport();
    const rendererStarted = performance.now();
    function failRenderer(message: string) {
      if (signal.aborted) return;
      ports.setError(message);
      ports.setStatus("error");
      viewer.sceneLost?.(message);
      endConnection();
      releaseRenderer?.();
    }
    const renderer = await hostTerminalRenderer(
      reportDraws,
      reportDraws && viewport
        ? (width, height, retry, peakPixels) => {
            const allowed = allowScenePaneCanvas(
              viewport,
              width,
              height,
              retry,
              "terminal",
              peakPixels,
            );
            if (!allowed && viewport.hasAttribute("data-scene-over-budget")) {
              // 同一任务允许当前订阅完成登记，再由错误边界结束流并提供重试。
              queueMicrotask(() => failRenderer(sceneBudgetMessage));
            }
            return allowed;
          }
        : undefined,
      failRenderer,
    );
    if (signal.aborted) {
      renderer?.dispose();
      return;
    }
    if (!renderer) throw new TerminalRendererUnavailable();
    sceneTiming(element, "renderer-created", rendererStarted);
    releaseRenderer = observeHostLink(
      element,
      route.route,
      renderer,
      route.takesBeforeArbitration,
      {
        viewer,
        reportDraws,
        relay: client.target.via === "relay",
        images: scene?.images.subscribe(address),
        signal,
        flow,
        reference,
        viewport: () => ports.viewport(),
        host: () => ports.host(),
        history: {
          key: historyKey,
          remember: rememberHistoryOffset,
          restore: restoreHistoryOffset,
          onScroll: onHistoryScroll,
        },
        retainCanvas: () => ports.retainCanvas(),
        fontSize: () => ports.fontSize(),
        attachViewport: ports.attachViewport,
        setGrid: (grid) => ports.setGrid(grid),
        setStatus: (status) => ports.setStatus(status),
        setError: (update) => ports.setError(update),
        painted,
        expireHidden,
      },
    );
  }

  async function observeControl() {
    // Companion 的流只带控制事件（接管、在场），不带终端输出（`output: false`，桌面主进程也只转发这种流）。
    for await (const event of terminalEvents(
      client,
      { environmentId, coreId, address },
      signal,
      Boolean(viewportKey) || !viewer.requestedVisibility,
      { output: false },
    )) {
      if (signal.aborted) break;
      if (event.kind === "control") {
        const first = !viewer.control;
        syncVisibility(event.streamId);
        flow.applyControl(viewer, event);
        resizeToViewport();
        // 窗格刚挂上（打开、切到这个标签）就是获得注意；之后的控制事件（别处接手）不抢回。
        // 画面还没出来时等第一帧再接管（要按字宽算行列）。
        if (first) flow.claim(viewer);
      } else if (event.kind === "data") {
        // 尺寸以 Host 的尺寸帧为准；万一流里带了输出也只记数不画（开发面板「经主进程的输出」应恒为 0）。
        noteMainProcessOutput(atob(event.data).length);
      }
    }
    if (!signal.aborted) {
      if (!viewer.visible) expireHidden();
      ports.setStatus("closed");
      endConnection();
    }
  }

  async function observe(element: HTMLDivElement) {
    if (client.target.via === "relay" && !(await localPresentationRoute())) {
      // 画面与控制流分别握手。接管仍等首帧和当前可见版本都就绪。
      await Promise.all([mountScreen(element), observeControl()]);
      return;
    }
    // 本地呈现路径的控制状态随数据通道的记录到达，不另开控制流。
    if ((await mountScreen(element)) === "local") return;
    if (!signal.aborted) await observeControl();
  }

  function syncVisibility(streamId: string) {
    if (viewer.requestedVisibility === viewer.visible) return;
    const revision = ++viewer.visibilityRevision;
    viewer.requestedVisibility = viewer.visible;
    const before = viewer.control;
    void setTerminalVisibility(client, streamId, revision, viewer.visible, viewer.signal).then(
      (event) => {
        if (
          !viewer.signal.aborted &&
          revision === viewer.visibilityRevision &&
          viewer.control === before
        ) {
          // 收到回执前可能已经切回窗格，先上报当前可见状态。
          syncVisibility(event.streamId);
          flow.applyControl(viewer, event);
        }
      },
      () => {
        if (viewer.signal.aborted || revision !== viewer.visibilityRevision) return;
        if (viewer.visible) ports.setStatus("error");
        else expireHidden();
      },
    );
  }

  function expireHidden() {
    if (ports.discardHidden) ports.discardHidden();
    else viewer.reconnectOnShow = true;
  }

  function applyVisibility() {
    if (connection.current !== viewer) return;
    const visible = ports.visible() || !!sizingRequest;
    const preparing = ports.preparing();
    if (viewer.visible === visible && !!viewer.preparing === preparing) return;
    const drawing = viewer.visible || viewer.preparing;
    viewer.preparing = preparing;
    if (visible && viewer.reconnectOnShow) {
      ports.setStatus("connecting");
      ports.setAttempt((current) => current + 1);
      return;
    }
    if (viewer.signal.aborted) return;
    if (viewer.visible && !visible) {
      viewer.terminal?.cancelComposition();
      viewer.terminal?.blur();
    }
    if (viewer.visible && !visible && viewer.canClaim?.()) viewer.sceneLost?.();
    const leaving = viewer.visible && !visible;
    viewer.visible = visible;
    if (leaving) {
      discardInput();
      delete viewer.receipt;
      delete viewer.targetGrid;
      // 后台保留（ADR-0015）：Host 的通道留着维持 PTY 尺寸，不再写；回到前台要重新接管。
      viewer.host?.suspend();
    }
    if (!drawing && (visible || preparing)) {
      if (viewer.sceneFeed) viewer.sceneFeed.live = false;
      viewer.hostFeed?.resume();
    }
    if (!visible && !preparing) {
      if (viewer.terminal) rememberHistoryOffset(viewer.terminal);
      viewer.hostFeed?.pause();
      if (viewer.sceneFeed) viewer.sceneFeed.live = false;
    }
    viewer.terminal?.setVisible(visible || preparing);
    viewer.localVt?.visibilityChanged(visible);
    // 后台候选晋级时沿用已收全的画面；暂停过的订阅等恢复后的完整 Host 快照。
    if (visible && viewer.sceneFeed?.live) viewer.terminal?.refresh("snapshot");
    viewer.observeSize(visible);
    ports.reportViewers(viewer.visible ? (viewer.control?.viewers ?? []) : []);
    if (viewer.control) syncVisibility(viewer.control.streamId);
  }

  /** 字体和字号就地改渲染器；持有输入权时按新字宽重算行列并发尺寸。 */
  function applyFont() {
    if (connection.current !== viewer) return;
    const terminal = viewer.terminal;
    const container = ports.viewport();
    if ((!ports.visible() && !ports.preparing()) || !terminal || !container) return;
    terminal.setAppearance({ fontSize: ports.fontSize(), fontFamily: ports.fontFamily() });
    // 格子像素跟着变（SIGO-193）：kitty 图片按新格子换算。
    const ratio = window.devicePixelRatio || 1;
    viewer.hostFeed?.cell(terminal.cellSize.width * ratio, terminal.cellSize.height * ratio);
    if (viewer.visible) flow.resize(viewer, container);
  }

  void observe(hostElement).catch((error: unknown) => {
    if (signal.aborted) return;
    // 终端 Host 或渲染器不可用（没有原生模块、浏览器没有 WebGPU/WebGL2 等）：说清原因，不让人以为是电脑离线。
    if (
      error instanceof TerminalHostUnavailable ||
      error instanceof TerminalRendererUnavailable ||
      error instanceof ScreenProtocolMismatch
    )
      ports.setError(error.message);
    if (!viewer.visible) expireHidden();
    if (
      (error instanceof HTTPError && error.response.status === 404) ||
      (error instanceof TerminalObservationError && error.status === 404)
    ) {
      ports.setStatus("unavailable");
      // 经中继时画面可能仍在启动，同时结束本窗格的画面订阅。
      if (client.target.via === "relay") {
        viewer.sceneLost?.("终端链接已失效。");
        controller.abort();
      }
    } else {
      ports.setStatus("error");
      endConnection();
    }
  });

  return {
    applyVisibility,
    applyFont,
    redraw: () => flow.redraw(viewer),
    canRedraw: () => flow.canRedraw(viewer),
    dispose() {
      viewer.terminal?.cancelComposition();
      viewer.terminal?.blur();
      controller.abort();
      ports.reportViewers([]);
      resizeObserver.disconnect();
      window.removeEventListener("resize", resizeToViewport);
      window.removeEventListener("focus", onAttention);
      document.removeEventListener("visibilitychange", onVisibility);
      connection.current = null;
      if (historyKey && viewer.terminal && !restoreHistory)
        saveViewportPreference(historyKey, viewer.terminal.getScroll().offset);
      viewer.terminal?.dispose();
      releaseRenderer?.();
      hostElement.replaceChildren();
    },
  };
}
