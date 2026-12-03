import { TERMINAL_KEY_MODS, type ScreenMirror } from "@sigo/terminal-host/client";
import { ALTERNATE_SCREEN_BIT } from "@sigo/terminal-host/contract";
import type { TerminalRenderer } from "@sigo/terminal-renderer/client";
import { mountTerminalView, type TerminalView, type TerminalViewHost } from "@sigo/terminal-view";
import type { TerminalGrid, TerminalReference } from "@sigo/terminals/contract";
import type { Dispatch, SetStateAction } from "react";

import { latencyTracer } from "../dev-hud/dev-hud-runtime.ts";
import { currentTerminalLook } from "../settings/terminal-appearance.ts";
import { HostInput, type HostInputEvent } from "./host-control.ts";
import type { HostTerminalRoute } from "./host-terminal.ts";
import { LocalEcho } from "./local-echo.ts";
import type { SceneImages } from "./scene-images.ts";
import { registerScenePane } from "./scene-panes.ts";
import { admitPrewarmBytes, allowScenePaneCanvas, scenePrewarmSpent } from "./scene-resources.ts";
// 终端 Host 的观察链路（SIGO-179 / SIGO-181 / SIGO-191 / SIGO-193）：首个尺寸帧到达时挂上视图，把镜像的
// 差分帧原样转给渲染器；历史、图片、控制、写回与剪贴板事件都接到视图与 HostInput 上。
import { sceneTiming } from "./scene-timing.ts";
import { isForwardedHostKey, terminalKeyPolicy } from "./shortcuts.ts";
import { terminalClipboardWrite } from "./terminal-clipboard.ts";
import { terminalViewHost } from "./terminal-gestures.ts";
import type { InputFlow } from "./terminal-input-flow.ts";
import {
  cardSurface,
  writable,
  type ViewerConnection,
  type ViewStatus,
} from "./terminal-session-types.ts";
import type { AttachTerminalViewport } from "./terminal-viewport.ts";

export interface HostLinkPorts {
  readonly viewer: ViewerConnection;
  readonly signal: AbortSignal;
  readonly reportDraws: boolean;
  readonly relay: boolean;
  readonly images: ReturnType<SceneImages["subscribe"]> | undefined;
  readonly flow: InputFlow;
  /** 视图挂载的容器与尺寸来源。 */
  readonly viewport: () => HTMLDivElement | null;
  /** 画面容器；用 `[hidden]` 判断整个窗格是否藏起来了。 */
  readonly host: () => HTMLDivElement | null;
  readonly reference: TerminalReference;
  /** 回看历史位置：键、恢复入口与用户滚动时的保存。 */
  readonly history: {
    readonly key: string | undefined;
    remember(view: TerminalView): void;
    restore(view: TerminalView): void;
    onScroll(offset: number): void;
  };
  readonly retainCanvas: () => boolean;
  readonly fontSize: () => number;
  /** 视图挂上后交给原生滚动视口（SIGO-195）；返回卸下时的清理。 */
  readonly attachViewport: AttachTerminalViewport;
  readonly setGrid: (grid: TerminalGrid | undefined) => void;
  readonly setStatus: (status: ViewStatus) => void;
  readonly setError: Dispatch<SetStateAction<string>>;
  readonly setRecoveryGated?: ((gated: boolean) => void) | undefined;
  /** 首帧出来了（会话据此进入查看态、恢复滚动位置并按本端尺寸接管）。 */
  readonly painted: () => void;
  /** 每帧渲染完成后上报时间戳，供 core 失联横幅展示最后一帧时间。 */
  readonly onFrame?: ((at: number) => void) | undefined;
  /** 流在窗格隐藏时结束：交给会话决定丢掉视图还是标记重连。 */
  readonly expireHidden: () => void;
}

/**
 * Host 路径（SIGO-179）：画面来自终端 Host 的差分帧，镜像交给视图画；尺寸帧即 core 的实际行列。
 * SIGO-181：推帧跟随显示帧节拍；窗格隐藏时暂停订阅（不收帧，也就没有后台输出上限的问题），显示时恢复拿整屏；
 * 回看历史由镜像按需向 Host 拉取。返回释放渲染器的回调（渲染器跟视图同生命周期，不随连接结束）。
 */
export function observeHostLink(
  element: HTMLDivElement,
  route: HostTerminalRoute,
  renderer: TerminalRenderer,
  takesBeforeArbitration: boolean,
  ports: HostLinkPorts,
): () => void {
  const { viewer, signal, flow, history } = ports;
  const linkGeneration = viewer.sessionGeneration;
  const isCurrentGeneration = () =>
    !signal.aborted &&
    (linkGeneration === undefined || viewer.sessionGeneration === linkGeneration);
  viewer.sceneUnsent = () => ports.setError("输入没有发出。");
  let routeGeneration = 0;
  let attachedViewport: ReturnType<AttachTerminalViewport>;
  let restoredReceipt: string | undefined;
  let owned = false;
  function ownsGrid() {
    return (
      viewer.control?.owner === "self" &&
      viewer.control.generation === viewer.receipt?.generation &&
      !!viewer.host?.confirmed
    );
  }
  function confirmViewport() {
    const current = ownsGrid();
    if (current !== owned) {
      owned = current;
      attachedViewport?.commitGrid(false);
    }
    const { receipt, control, targetGrid, terminal } = viewer;
    if (
      sizePending ||
      !receipt ||
      receipt.receipt === restoredReceipt ||
      !viewer.host?.confirmed ||
      control?.owner !== "self" ||
      control.generation !== receipt.generation ||
      !terminal ||
      terminal.cols !== targetGrid?.cols ||
      terminal.rows !== targetGrid.rows
    )
      return;
    restoredReceipt = receipt.receipt;
    attachedViewport?.commitGrid(true);
  }
  viewer.confirmViewport = confirmViewport;
  signal.addEventListener("abort", () => attachedViewport?.dispose(), { once: true });
  viewer.takesBeforeArbitration = takesBeforeArbitration;
  const viewport = ports.viewport();
  const scenePane =
    ports.reportDraws &&
    viewport &&
    registerScenePane(viewport, viewer, renderer, () => {
      const frame = mirror.images();
      return frame.complete && ports.images?.complete() !== false ? frame.version : undefined;
    });
  if (scenePane) viewer.sceneFeed = scenePane;
  let restoreReflow: (() => void) | undefined;
  let sizePending = false;
  let gridRevision = 0;
  const subscribedAt = performance.now();
  const { mirror, subscription } = route.observe(
    { coreId: ports.reference.coreId, address: ports.reference.address },
    {
      ...(ports.relay && {
        accountBytes(bytes: number) {
          if (viewer.visible || !viewer.preparing) return;
          const panel = viewport?.closest("[data-scene-prewarm], [data-scene-speculative]");
          const shell = panel?.closest(".workbench-shell");
          if (shell && !admitPrewarmBytes(shell, bytes)) {
            // 已接收的这一帧保持完整。把后续帧留到点击时恢复，输入及正式交接不受空闲预算约束。
            panel?.dispatchEvent(new Event(scenePrewarmSpent, { bubbles: true }));
          }
        },
      }),
      history(page, reset) {
        if (signal.aborted || !viewer.terminal) return;
        viewer.terminal.refresh({ search: !page });
        history.restore(viewer.terminal);
        if (reset) {
          restoreReflow?.();
          restoreReflow = undefined;
        }
      },
      modesPending() {
        sizePending = true;
        gridRevision++;
        const terminal = viewer.terminal;
        if (signal.aborted || !terminal) return;
        history.remember(terminal);
        terminal.refresh();
      },
      portReplaced() {
        if (!isCurrentGeneration()) return;
        routeGeneration++;
        viewer.cancelClipboard?.();
        viewer.terminal?.resetKeyOwnership();
        viewer.host?.onDisconnect();
        // Host 重启并交接新端口后重新进入首帧与本次输入权门控，确认新首帧与输入权前禁止输入。
        viewer.painted = false;
        viewer.recoveryGate = true;
        ports.setRecoveryGated?.(true);
        viewer.terminal?.updateSearchAvailability();
      },
      searchReady: () => viewer.terminal?.updateSearchAvailability(),
      control(state) {
        if (!isCurrentGeneration()) return;
        viewer.host?.onHostControl(state);
        flow.settleRecoveryGate(viewer);
        confirmViewport();
        if (state === "unavailable") ports.setError("没能取得输入权，请重试。");
      },
      written: (seq, at, requestId) => {
        if (!isCurrentGeneration()) return;
        viewer.host?.onWritten(seq, at, requestId);
      },
      images() {
        if (signal.aborted) return;
        const images = mirror.images();
        if (ports.images && images.complete) {
          ports.images.placements(images.placements.map(({ image }) => image.id));
          viewport?.toggleAttribute("data-scene-images-missing", !ports.images.complete());
        }
        viewer.terminal?.refresh({ search: false });
      },
      clipboard(text) {
        if (signal.aborted) return;
        const allowed = terminalClipboardWrite(text, {
          paneFocused: viewer.terminal?.hasFocus() ?? false,
          windowFocused: document.hasFocus(),
          visible: viewer.visible && !ports.host()?.closest("[hidden]"),
        });
        // 写失败（浏览器不给权限）不打扰用户：程序那边本来就收不到回执。
        if (allowed !== undefined)
          void navigator.clipboard?.writeText(allowed).catch(() => undefined);
      },
      unsent: (seq, requestId) => {
        if (!isCurrentGeneration()) return;
        viewer.host?.onUnsent(seq, requestId);
      },
      unknown: (seq, requestId) => {
        if (!isCurrentGeneration()) return;
        viewer.host?.onUnknown(seq, requestId);
      },
      screenTake: (requestId, result) => {
        if (!isCurrentGeneration()) return;
        viewer.host?.onScreenTake(requestId, result);
      },
      prepareGrid(frame, snapshot, commit) {
        if (signal.aborted || !viewer.terminal || (!viewer.visible && !viewer.preparing))
          return false;
        // 候选场景已有源画面覆盖；工作台会等候选实时 backing 就绪再发布，只给已显示的网格保留旧像素。
        if (viewport?.closest('.workspace-tree[data-preparing], [data-scene-role="target"]'))
          return false;
        gridRevision++;
        sizePending = true;
        const { cols, rows, cursor, modes } = frame;
        restoreReflow = attachedViewport?.rememberReflow(cols);
        const overlay = viewer.terminal.overlayForGrid(
          cols,
          rows,
          cursor,
          !!(modes & ALTERNATE_SCREEN_BIT),
        );
        return renderer.prepareGrid(cols, rows, snapshot, commit, overlay);
      },
      cancelGrid() {
        restoreReflow = undefined;
        renderer.cancelGrid();
      },
      sizePending() {
        gridRevision++;
        sizePending = true;
        if (scenePane) scenePane.live = false;
      },
      frame(frame, _bytes, buffer, searchChanged, prepared) {
        if (!isCurrentGeneration()) return;
        // 同一份差分帧原样转给渲染 Worker（转移，不拷贝）；主线程镜像只供输入层读模式与光标。
        if (!prepared) renderer.pushFrame(buffer);
        if (frame.kind === "snapshot") ports.images?.snapshot();
        const grid = mirror.getDimensions();
        const terminal = viewer.terminal;
        sizePending = false;
        if (terminal && (terminal.cols !== grid.cols || terminal.rows !== grid.rows)) {
          viewer.host?.onScreenResize();
          ports.setGrid(grid);
          terminal.resize(grid.cols, grid.rows);
          attachedViewport?.commitGrid(false);
        }
        if (scenePane && frame.kind === "snapshot" && (viewer.visible || viewer.preparing))
          scenePane.live = true;
        const tracer = latencyTracer();
        const echoed = tracer.echo(viewer, performance.now());
        // 预测回显（SIGO-191）先按新屏幕核对，视图 refresh 时与这一帧同一任务推出图层。
        viewer.host?.onScreenFrame();
        if (terminal) {
          terminal.refresh({
            ...(viewer.visible && frame.kind === "snapshot" && { frame: "snapshot" }),
            search: searchChanged,
          });
          history.restore(terminal);
        } else {
          ports.setGrid(grid);
          sceneTiming(element, "host-snapshot", subscribedAt);
          const mountStarted = performance.now();
          const view = mount(
            element,
            grid,
            mirror,
            renderer,
            terminalViewHost(subscription, mirror, () => (sizePending ? undefined : gridRevision)),
          );
          if (viewer.visible && frame.kind === "snapshot") view.refresh("snapshot");
          sceneTiming(element, "view-mounted", mountStarted);
        }
        if (echoed.length) requestAnimationFrame(() => tracer.painted(echoed, performance.now()));
        confirmViewport();
        ports.onFrame?.(Date.now());
        ports.painted();
      },
      end(reason) {
        if (!isCurrentGeneration()) return;
        viewer.cancelClipboard?.();
        viewer.host?.onDisconnect();
        if (!viewer.visible) ports.expireHidden();
        if (reason === "unavailable") return ports.setStatus("unavailable");
        ports.setStatus(reason === "closed" ? "closed" : "error");
        viewer.disconnect();
      },
    },
  );
  viewer.hostFeed = subscription;
  // 本地预测回显（SIGO-191）：往返高时才开（远程经中继）；桌面本机往返约 1ms，不会预测。
  const echo = new LocalEcho(mirror, {
    now: () => performance.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    onChange: (prediction) => {
      if (!signal.aborted) viewer.terminal?.setPrediction(prediction);
    },
  });
  viewer.host = new HostInput(
    subscription,
    latencyTracer(),
    {
      accepted: (value) => flow.report(viewer, "accepted", value),
      unsent: (value) => flow.report(viewer, "unsent", value),
      unknown: (value) => flow.report(viewer, "unknown", value),
      pasteFailed: (result) =>
        ports.setError(
          {
            unknown: "无法确认粘贴是否送达。请先检查终端。",
            unsent: "粘贴没有送达。请确认终端模式和输入状态后重试。",
            unsupported: "当前终端 Host 不支持安全粘贴。请更新连接的 Sigo。",
          }[result],
        ),
      controlLost: () => viewer.terminal?.resetKeyOwnership(),
    },
    echo,
  );
  signal.addEventListener(
    "abort",
    () => {
      if (signal.reason === "dispose") viewer.host?.dispose();
      else viewer.host?.onDisconnect();
      echo.dispose();
    },
    { once: true },
  );
  if (!viewer.visible && !viewer.preparing) subscription.pause();
  signal.addEventListener("abort", subscription, { once: true });
  return () => renderer.dispose();

  /** 首个尺寸事件到达时挂上终端视图。挂上不抢焦点：用户点选或在视口按 Enter 后才进入键盘输入。 */
  function mount(
    target: HTMLDivElement,
    grid: TerminalGrid,
    model: ScreenMirror,
    paint: TerminalRenderer,
    host: TerminalViewHost,
  ) {
    const container = ports.viewport();
    const { look, theme, fontFamily } = currentTerminalLook();
    const view = mountTerminalView(target, {
      ...grid,
      appearance: { fontSize: ports.fontSize(), fontFamily, theme },
      label: "终端输入",
      inputTabIndex: -1,
      allowHostKey: isForwardedHostKey,
      ...terminalKeyPolicy,
      legacyEdit: (event) =>
        subscription.legacyEditingSupported?.() ? terminalKeyPolicy.legacyEdit(event) : undefined,
      // 历史与当前屏幕由宿主的统一原生滚动区域管理（SIGO-195）。
      externalScroll: true,
      ...(scenePane &&
        viewport && {
          allowImagePixels: (pixels: number) =>
            allowScenePaneCanvas(
              viewport,
              pixels,
              1,
              () => viewer.terminal?.refresh({ search: false }),
              "images",
            ),
        }),
      // Host 路径：按键与鼠标发语义化事件，由 Host 按终端此刻的模式编码（SIGO-186）。
      ...(model && { model, inputEvents: true }),
      ...(paint && { renderer: paint }),
      // 选区手势与回看搜索也交给 Host（SIGO-192，与 Ghostty 一致）。
      host,
    });
    viewer.look = look;
    // 视口留白（终端画布外的边距和横向滚动区）跟画布同底。
    container?.style.setProperty("--surface-terminal", theme.background ?? "");
    // 窗格卡片里，终端默认底色跟着卡片表面（决策 0023）：焦点切换整卡一起变亮。
    const surface = cardSurface(container);
    if (surface) {
      view.setSurface(surface);
      container?.style.setProperty("--surface-terminal", surface);
    }
    viewer.terminal = view;
    attachedViewport = ports.attachViewport(view, model, ownsGrid);
    view.setRetainCanvas(ports.retainCanvas());
    view.setVisible(viewer.visible || !!viewer.preparing);
    // 只转发用户输入；终端对查询序列的自动回复（reply）不是输入，不触发接管。输入法组合不发事件。
    // 指针派生的输入（鼠标上报、全屏程序里滚轮换成的方向键）不算有意输入（GLOSSARY「接管」）：
    // 本机已持有输入权才送，否则丢弃，不接管、不改 PTY 尺寸。
    view.on("input", ({ kind, data, at, key, mouse, pasteMode }) => {
      const mode = viewer.inputMode?.();
      const event = key ? keyInput(key) : mouse ? { mouse } : undefined;
      if (key?.action === "release") {
        const send = () => flow.sendRaw(viewer, "", undefined, event);
        if (mode !== "blocked" && viewer.sceneInput?.holdRelease(key.code, send)) return;
        send();
        return;
      }
      if (kind === "key" || kind === "text" || kind === "paste") viewer.cancelClipboard?.();
      if (mode === "blocked" || element.closest("[inert], [hidden]")) {
        if (kind === "paste") ports.setError("未能粘贴。当前终端输入已暂停。");
        return;
      }
      if (kind === "paste" && pasteMode === undefined) {
        ports.setError("未能粘贴。终端模式正在同步，请稍后再试。");
        return;
      }
      // 场景交接和隐式接管都可能先收下字节。最终写入时仍须属于该视图及其当前 DEC 2004 模式。
      const paste = pasteMode && {
        mode: pasteMode,
        currentMode: () =>
          viewer.terminal === view && !signal.aborted && !view.pasteBlocked
            ? view.pasteMode
            : undefined,
      };
      if (mode === "queue" || viewer.sceneInput) {
        if (kind === "key" || kind === "paste" || kind === "text") {
          viewer.sceneInput?.hold(
            data,
            () => flow.sendRaw(viewer, data, kind === "key" ? at : undefined, event, paste),
            key?.action === "press" ? key.code : undefined,
          );
        }
        return;
      }
      if ((kind === "mouse" || kind === "wheel") && (sizePending || !writable(viewer))) return;
      flow.sendRaw(viewer, data, kind === "key" ? at : undefined, event, paste);
    });
    // 焦点上报（SIGO-193）：输入框得到 / 失去焦点交给 Host，程序开了 DEC 1004 时收到 CSI I / O。
    // 若窗格正处于恢复门控且已首帧就绪但尚未接管，聚焦时按自动恢复规则尝试接管（不抢占其他设备输入权）。
    view.on("focus", (focused) => {
      viewer.host?.setFocus(focused);
      if (focused && viewer.recoveryGate && viewer.painted && viewer.control && !viewer.taking) {
        flow.claim(viewer, { autoRecovery: true });
      }
    });
    reportCell(view);
    if (history.key) view.on("scroll", ({ offset }) => history.onScroll(offset));
    return view;
  }

  function keyInput(key: NonNullable<HostInputEvent["key"]>): HostInputEvent {
    const chord = key.mods & ~(TERMINAL_KEY_MODS.capsLock | TERMINAL_KEY_MODS.numLock);
    if (
      !takesBeforeArbitration ||
      key.unshifted !== "v".charCodeAt(0) ||
      (key.action !== "release" && chord !== TERMINAL_KEY_MODS.ctrl) ||
      !subscription.isDirect?.()
    )
      return { key };
    // 等待接管或场景交接的按键仍绑定发起时的 Host 路由。
    const generation = routeGeneration;
    return {
      key,
      routeCurrent: () => generation === routeGeneration && subscription.isDirect?.() === true,
    };
  }

  /** 格子的设备像素报给 Host（SIGO-193）：kitty 图片按它换算，接管时经 FACTS 告诉 core。 */
  function reportCell(view: TerminalView) {
    const { width, height } = view.cellSize;
    const ratio = window.devicePixelRatio || 1;
    viewer.hostFeed?.cell(width * ratio, height * ratio);
  }
}
