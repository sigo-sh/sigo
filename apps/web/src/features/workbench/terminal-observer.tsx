import type {
  ControlHolder,
  TerminalControlEvent,
  TerminalGrid,
  TerminalReference,
} from "@sigo/terminals/contract";
import { Link } from "@tanstack/react-router";
import type { Terminal } from "ghostty-web";
import { HTTPError } from "ky";
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";

import { Alert, AlertDescription, Separator } from "../../ui/index.ts";
import { useDesktopFocus } from "../desktop/desktop-focus.ts";
import { takeTerminalControl, terminalEvents } from "../environment/environment-api.ts";
import { useEnvironmentRenewing } from "../environment/use-environment.ts";
import {
  readAppearance,
  resolvedTheme,
  useAppearance,
  useResolvedTheme,
} from "../settings/appearance.ts";
import {
  currentTerminalPalette,
  ghosttyTheme,
  terminalFontFamily,
  terminalLook,
} from "../settings/terminal-appearance.ts";
import {
  readViewportPreference,
  saveViewportPreference,
} from "../settings/viewport-preferences.ts";
import { useCoreLink } from "./core-link.ts";
import {
  ControlPill,
  PaneGrid,
  PaneLostBar,
  TakeoverBanner,
  type PaneConnection,
} from "./pane-chrome.tsx";
import { registerReclaim } from "./pane-reclaim.ts";
import {
  settlePaneFocus,
  settleTerminalFocus,
  takeSidebarFocusHold,
  usePaneFocusRequest,
  useTerminalFocusRequest,
} from "./pane-requests.ts";
import { undeliveredKey } from "./pane-status.ts";
import {
  canWrite,
  dataCommand,
  enqueueCommand,
  type CommandResult,
  type ViewerCommands,
} from "./viewer-commands.ts";
import { useComputerClient } from "./workbench-context.ts";
import { workbenchLink } from "./workbench-links.ts";

/** 随包的 JetBrains Mono 先加载好再量字宽，否则首屏按回退字体算出网格。本机字体不需要加载。 */
async function loadMonoFont() {
  try {
    await document.fonts.load(`14px ${terminalFontFamily("jetbrains-mono")}`);
  } catch {
    // 字体加载失败时按回退等宽字体显示，不挡终端。
  }
}

async function loadGhostty() {
  const [{ Ghostty, Terminal }, { default: wasmUrl }] = await Promise.all([
    import("ghostty-web"),
    import("ghostty-web/ghostty-vt.wasm?url"),
    loadMonoFont(),
  ]);
  return { Terminal, ghostty: await Ghostty.load(wasmUrl) };
}

/**
 * 终端配色取外观偏好（DeskAppearance「终端 · 配色」）落到的调色板。Ghostty 在创建时把前景、背景
 * 写进 WASM 终端，打开后不能换色，所以配色或主题变了要重建终端（见 TerminalObserver 的配色 effect）。
 * 字体和字号可以在打开后改。
 */
function currentTerminalLook() {
  const appearance = readAppearance();
  const theme = resolvedTheme(appearance.theme);
  return {
    look: terminalLook(appearance, theme),
    theme: ghosttyTheme(currentTerminalPalette(appearance, theme)),
    fontFamily: terminalFontFamily(appearance.terminalFont),
  };
}

/** 就地换字号和字体；Ghostty 重量字宽，画布随之变大或变小。 */
function setTerminalFont(terminal: Terminal, fontSize: number, fontFamily: string) {
  if (terminal.options.fontSize !== fontSize) terminal.options.fontSize = fontSize;
  if (terminal.options.fontFamily !== fontFamily) terminal.options.fontFamily = fontFamily;
}

let ghostty: ReturnType<typeof loadGhostty> | undefined;

function terminalEmulator() {
  ghostty ??= loadGhostty().catch((error: unknown) => {
    ghostty = undefined;
    throw error;
  });
  return ghostty;
}

type ViewStatus = PaneConnection;

/**
 * 交给窗格框的几项：core 实际的行列（还没收到尺寸时没有）、控制胶囊，以及远端电脑失联时的失联条
 * （DeskStatePanes，放在窗格底部）。
 */
export interface TerminalChrome {
  grid: ReactNode;
  control: ReactNode;
  /** 被别处接管时的接管提示，挂在标题栏下方。 */
  banner: ReactNode;
  footer: ReactNode;
}
interface ViewerConnection extends ViewerCommands {
  terminal?: Terminal;
  /** 终端创建时的调色板；配色变了且没在操作时重连，按新配色重画。 */
  look?: ReturnType<typeof terminalLook>;
  targetGrid?: TerminalGrid;
  painting?: boolean;
  /** 本窗格在操作时失去了控制权、还没看到接手的一方（被接走时环境先发一次「无人操作」再发「对方操作」）。 */
  released?: boolean;
}

/** 接管后终端铺满视口：视口由窗格区撑开（不限高），行列按视口内尺寸和字宽算。 */
function preferredGrid(viewport: HTMLElement, terminal: Terminal): TerminalGrid {
  const metrics = terminal.renderer?.getMetrics();
  if (!metrics?.width || !metrics.height) return { cols: terminal.cols, rows: terminal.rows };
  return {
    cols: Math.max(2, Math.floor((viewport.clientWidth - 16) / metrics.width)),
    rows: Math.max(2, Math.floor((viewport.clientHeight - 16) / metrics.height)),
  };
}

/**
 * ⌘J 打开终端时焦点留在侧栏条目上。Ghostty 的 open 会当场聚焦自己，
 * 再用 setTimeout 补聚焦一次；当场还一次，等它补完再还一次（期间焦点被用户移走就不动）。
 */
function returnFocusAfterOpen(focused: HTMLElement, terminal: HTMLElement) {
  focused.focus({ preventScroll: true });
  setTimeout(() => {
    const active = document.activeElement;
    if (focused.isConnected && active && terminal.contains(active))
      focused.focus({ preventScroll: true });
  }, 0);
}

export function TerminalObserver({
  reference,
  title,
  coreName,
  onConnectionEnd,
  viewportKey,
  paneFontSize,
  frame,
  exited = false,
  focused = true,
  paneId,
  onViewers,
}: {
  reference: TerminalReference;
  title: string;
  /** 终端页标题下的 core 展示名；一台电脑上只有一个 core 时不给。界面不显示 coreId。 */
  coreName?: string | undefined;
  onConnectionEnd: () => void;
  /** 布局窗格：滚动位置按这个键存在本机；单个终端页没有。 */
  viewportKey?: string;
  /** 窗格自己的字号（窗格菜单里调）；没有时跟随外观偏好。 */
  paneFontSize?: number | undefined;
  /** 布局窗格把尺寸和控制胶囊放进自己的标题栏；没有时（单个终端页）放在终端上方一行。 */
  frame?: (chrome: TerminalChrome, view: ReactNode) => ReactNode;
  /**
   * 进程已退出（目录里的终端已结束）：不再连接，保留看着它退出时的最后一帧，不显示控制胶囊和断线提示；
   * 退出条由窗格给出。
   */
  exited?: boolean;
  /** 焦点窗格：⌘⇧T 先接回它。单个终端页始终是。 */
  focused?: boolean;
  /** 布局窗格的 id：新建终端后或弹窗取消时，主区经 requestPaneFocus 把 DOM 焦点交给这个窗格的终端。 */
  paneId?: string;
  /** 在场投影（SIGO-115）：除了本机这一方，此刻还有谁开着这个终端；断开或卸下时报空。 */
  onViewers?: (viewers: readonly ControlHolder[]) => void;
}) {
  const { environmentId, coreId, address } = reference;
  const client = useComputerClient(environmentId);
  const headingId = useId();
  const scrollKey = viewportKey && `${viewportKey}:scroll`;
  const historyKey = viewportKey && `${viewportKey}:history`;
  const appearance = useAppearance();
  const fontSize = paneFontSize ?? appearance.terminalFontSize;
  const fontFamily = terminalFontFamily(appearance.terminalFont);
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const connection = useRef<ViewerConnection>(null);
  const [status, setStatus] = useState<ViewStatus>("connecting");
  const [attempt, setAttempt] = useState(0);
  const [owner, setOwner] = useState<TerminalControlEvent["owner"]>("none");
  const [holder, setHolder] = useState<ControlHolder>();
  // core 实际的行列：来自终端流的 resize 事件，不按本地画布推算。
  const [grid, setGrid] = useState<TerminalGrid>();
  const [writable, setWritable] = useState(false);
  const [taking, setTaking] = useState(false);
  const [operationError, setOperationError] = useState("");
  // 本窗格在操作时被别处接管（DeskStatePanes 接管提示）：记下接手的一方和没送达的那次输入。
  const [takeover, setTakeover] = useState<{ holder: ControlHolder | undefined }>();
  // 最近一次没送达的可见输入；被接管的那一刻往往先于控制事件到达，所以单独记。
  const [undelivered, setUndelivered] = useState<string>();
  // 接力：单个终端页打开即聚焦，布局里的窗格获得焦点时聚焦。
  const focusHandlers = useDesktopFocus(reference, !viewportKey);
  const focusRequested = usePaneFocusRequest() === paneId && paneId !== undefined;
  // 本机 core 断开：保留最后一帧（由工作台调暗），不显示本窗格的断线提示。恢复后由上层换 key 重新挂载、重连终端流。
  const coreLink = useCoreLink();

  const reportViewers = useEffectEvent((viewers: readonly ControlHolder[]) => onViewers?.(viewers));

  // 单个终端页没有窗格 id：Inbox 点开、⌘K 选中（经 requestTerminalFocus）或直接打开、刷新（焦点在 body 上）时，
  // 挂上后把焦点交给终端视口一次，接着按的键不丢。焦点已在别处（⌘J 落在侧栏条目上）时不抢。
  const terminalFocusRequested = useTerminalFocusRequest(reference) && !viewportKey;
  const focusStandalone = useEffectEvent(() => {
    const active = document.activeElement;
    if (!terminalFocusRequested && active && active !== document.body) return;
    viewport.current?.focus({ preventScroll: true });
    settleTerminalFocus(reference);
  });
  useEffect(() => {
    if (!viewportKey) focusStandalone();
  }, [viewportKey, terminalFocusRequested]);

  // 主区请这个窗格拿焦点（新建出来的窗格、弹窗取消后交还）：聚焦终端视口，撤掉请求。
  useEffect(() => {
    if (!focusRequested || !paneId) return;
    viewport.current?.focus({ preventScroll: true });
    settlePaneFocus(paneId);
  }, [focusRequested, paneId]);

  function syncControl(viewer: ViewerConnection) {
    reportViewers(viewer.control?.viewers ?? []);
    const writable = canWrite(viewer);
    if (viewer.terminal) {
      viewer.terminal.options.disableStdin = !writable;
      if (viewer.terminal.element) viewer.terminal.element.contentEditable = String(writable);
    }
    setOwner(viewer.control?.owner ?? "none");
    setHolder(viewer.control?.holder);
    setWritable(writable);
  }

  function resizeViewer(viewer: ViewerConnection, element: HTMLElement) {
    if (!viewer.terminal || !canWrite(viewer) || !element.clientWidth) return;
    const grid = preferredGrid(element, viewer.terminal);
    if (grid.cols === viewer.targetGrid?.cols && grid.rows === viewer.targetGrid.rows) return;
    viewer.targetGrid = grid;
    void enqueueCommand(viewer, { kind: "resize", ...grid }).then((result) => {
      if (result !== "accepted" && viewer.targetGrid === grid) delete viewer.targetGrid;
      if (result === "unknown" && connection.current === viewer) {
        syncControl(viewer);
        setOperationError("没能确认终端尺寸，重新接管后再试。");
      }
    });
  }

  async function takeControl() {
    const viewer = connection.current;
    const element = viewport.current;
    if (!viewer?.control || !viewer.terminal || !element || taking) return;
    setTaking(true);
    setOperationError("");
    const grid = preferredGrid(element, viewer.terminal);
    try {
      const receipt = await takeTerminalControl(viewer.client, viewer.control, grid, viewer.signal);
      if (viewer.signal.aborted) return;
      viewer.receipt = receipt;
      viewer.targetGrid = grid;
      syncControl(viewer);
      resizeViewer(viewer, element);
    } catch (error) {
      if (
        !viewer.signal.aborted &&
        !(error instanceof HTTPError && error.response.status === 409)
      ) {
        setOperationError("接管没有成功，请重试。");
      }
    } finally {
      if (connection.current === viewer) setTaking(false);
    }
  }

  function reportInput(viewer: ViewerConnection, result: CommandResult, value?: string) {
    if (result === "accepted") {
      setUndelivered(undefined);
      return;
    }
    // 没送达的可见输入写进接管提示（「你最后按的 y 没有送达」）；已被接管时不再另弹错误。
    if (result === "unsent") {
      const key = value === undefined ? undefined : undeliveredKey(value);
      if (key) setUndelivered(key);
      if (viewer.control?.owner === "other") return;
    }
    if (result === "unknown") {
      if (connection.current === viewer) syncControl(viewer);
      setOperationError("不确定输入是否送达，先看一眼终端再继续输入。");
    } else if (result === "unsent" && !viewer.signal.aborted) {
      setOperationError((current) => current || "输入没有发出。");
    }
  }

  const updateControl = useEffectEvent(syncControl);
  // 自己在操作时控制权落到别处：显示接管提示；自己重新接管或别处放手后收起。
  const noteTakeover = useEffectEvent((viewer: ViewerConnection, event: TerminalControlEvent) => {
    if (event.owner === "other") {
      if (viewer.released) {
        viewer.released = false;
        setTakeover({ holder: event.holder });
        // 接管提示已经说明了，不再叠「输入没有发出」。
        setOperationError("");
      } else setTakeover((current) => current && { holder: event.holder });
    } else if (event.owner === "self") {
      viewer.released = false;
      setTakeover(undefined);
      setUndelivered(undefined);
    }
    // 「无人操作」：别处放手时提示收起；刚被收回、接手方还没到时先不动。
    else if (!viewer.released) setTakeover(undefined);
  });
  const startExited = useEffectEvent(() => exited);
  const updateSize = useEffectEvent(resizeViewer);
  const currentFontSize = useEffectEvent(() => fontSize);
  const sendRawInput = useEffectEvent((viewer: ViewerConnection, value: string) => {
    if (!canWrite(viewer) || viewer.painting) return;
    const command = dataCommand(value);
    if (command) {
      void enqueueCommand(viewer, command).then((result) => reportInput(viewer, result, value));
    } else {
      setOperationError("输入太长，分几次发。");
    }
  });

  useEffect(() => {
    const element = host.current;
    const container = viewport.current;
    // 打开时进程就已退出：没有可连的终端流，只显示退出条（画面不保留，见票的偏差）。
    if (!element || !container || startExited()) return;
    const controller = new AbortController();
    const { signal } = controller;
    const viewer: ViewerConnection = {
      client,
      signal,
      tail: Promise.resolve(),
      queued: 0,
    };
    connection.current = viewer;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let restoreViewport = !!scrollKey;
    const scrollLeft = readViewportPreference(scrollKey && `${scrollKey}:x`, 0);
    const scrollTop = readViewportPreference(scrollKey && `${scrollKey}:y`, 0);
    let restoreHistory = readViewportPreference(historyKey, 0);

    function restoreScroll() {
      if (!restoreViewport || !viewer.terminal || !container?.clientWidth) return;
      restoreViewport = false;
      container.scrollTo(scrollLeft, scrollTop);
    }

    function scheduleResize() {
      restoreScroll();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (container) updateSize(viewer, container);
      }, 120);
    }
    const resizeObserver = new ResizeObserver(scheduleResize);
    resizeObserver.observe(container);
    window.addEventListener("resize", scheduleResize);

    function endConnection() {
      controller.abort();
      delete viewer.control;
      updateControl(viewer);
      setTaking(false);
      onConnectionEnd();
    }

    async function observe(element: HTMLDivElement) {
      const emulator = await terminalEmulator();
      if (signal.aborted) return;
      let painted = false;
      for await (const event of terminalEvents(
        client,
        { environmentId, coreId, address },
        signal,
      )) {
        if (signal.aborted) break;
        const terminal = viewer.terminal;
        if (event.kind === "control") {
          if (canWrite(viewer) && event.owner !== "self") viewer.released = true;
          viewer.control = event;
          noteTakeover(viewer, event);
          updateControl(viewer);
          scheduleResize();
        } else if (event.kind === "resize") {
          setGrid({ cols: event.cols, rows: event.rows });
          if (terminal) {
            terminal.resize(event.cols, event.rows);
          } else {
            const { look, theme, fontFamily } = currentTerminalLook();
            const opened = new emulator.Terminal({
              ghostty: emulator.ghostty,
              cols: event.cols,
              rows: event.rows,
              disableStdin: true,
              fontSize: currentFontSize(),
              fontFamily,
              theme,
            });
            viewer.look = look;
            // 视口留白（终端画布外的边距和横向滚动区）跟画布同底。
            container?.style.setProperty("--terminal-background", theme.background ?? "");
            const focused = document.activeElement;
            opened.open(element);
            viewer.terminal = opened;
            opened.onData((value) => sendRawInput(viewer, value));
            if (historyKey) {
              opened.onScroll(() => {
                if (viewer.painting) return;
                restoreHistory = 0;
                saveViewportPreference(historyKey, opened.getViewportY());
              });
            }
            // 查看模式保留选区和复制所需的焦点能力。
            element.contentEditable = "false";
            element.tabIndex = -1;
            element.setAttribute("role", "presentation");
            element.removeAttribute("aria-label");
            element.removeAttribute("aria-multiline");
            const selectionInput = element.querySelector("textarea");
            if (selectionInput) {
              selectionInput.readOnly = true;
              selectionInput.tabIndex = -1;
              selectionInput.setAttribute("aria-label", "Terminal selection");
              selectionInput.blur();
            }
            if (focused instanceof HTMLElement && focused !== document.body) {
              // ⌘J 打开的终端：焦点按约定留在侧栏条目上，连 Ghostty 补的那次聚焦也还回去；其余情况只还一次。
              if (takeSidebarFocusHold({ environmentId, coreId, address }))
                returnFocusAfterOpen(focused, element);
              else focused.focus({ preventScroll: true });
            }
          }
        } else {
          if (!terminal) throw new Error("Missing initial terminal size.");
          // Ghostty 也经 onData 发出终端查询的回复，观察视图只转发用户输入。
          const previousOffset = historyKey ? terminal.getViewportY() : 0;
          const previousLength = historyKey ? terminal.getScrollbackLength() : 0;
          viewer.painting = true;
          try {
            terminal.write(Uint8Array.from(atob(event.data), (byte) => byte.charCodeAt(0)));
            if (restoreHistory || previousOffset) {
              const offset =
                restoreHistory ||
                previousOffset + Math.max(0, terminal.getScrollbackLength() - previousLength);
              terminal.scrollLines(-offset);
              const offsetAfterPaint = terminal.getViewportY();
              if (offsetAfterPaint >= restoreHistory) {
                restoreHistory = 0;
                if (offsetAfterPaint !== previousOffset)
                  saveViewportPreference(historyKey, offsetAfterPaint);
              }
            }
          } finally {
            viewer.painting = false;
          }
          if (!painted) {
            painted = true;
            setStatus("viewing");
            restoreScroll();
          }
        }
      }
      if (!signal.aborted) {
        setStatus("closed");
        endConnection();
      }
    }

    void observe(element).catch((error: unknown) => {
      if (signal.aborted) return;
      if (error instanceof HTTPError && error.response.status === 404) {
        setStatus("unavailable");
      } else {
        setStatus("error");
        endConnection();
      }
    });
    return () => {
      controller.abort();
      reportViewers([]);
      clearTimeout(resizeTimer);
      resizeObserver.disconnect();
      window.removeEventListener("resize", scheduleResize);
      connection.current = null;
      viewer.terminal?.dispose();
      element.replaceChildren();
    };
  }, [client, environmentId, coreId, address, attempt, onConnectionEnd, scrollKey, historyKey]);

  // 环境在重读（终端流断开后经中继重新接入）时，点「重新连接终端」先排队，读完再连：
  // 否则这次连接还带着已失效的会话，第一次必然打不开（SIGO-97 B12）。
  const renewing = useEnvironmentRenewing();
  const [retryQueued, setRetryQueued] = useState(false);
  if (retryQueued && !renewing) {
    setRetryQueued(false);
    setAttempt(attempt + 1);
  }

  function retry() {
    setStatus("connecting");
    if (renewing) setRetryQueued(true);
    else setAttempt((value) => value + 1);
  }

  // 终端配色随外观偏好和主题：只读查看时重连，按新配色重画；正在操作时不重连（会丢控制权），
  // 下次打开再换色。
  const look = terminalLook(appearance, useResolvedTheme());
  const repaintForLook = useEffectEvent(() => {
    const viewer = connection.current;
    if (viewer?.terminal && viewer.look !== look && !canWrite(viewer)) retry();
  });
  useEffect(() => {
    repaintForLook();
  }, [look]);

  // 字体和字号就地改渲染器。只读时只缩放本地画面，不发尺寸，电脑上的 PTY 不变；
  // 操作中按新字宽重算行列并发尺寸（resizeViewer 只在可写时发）。
  const applyFont = useEffectEvent(() => {
    const viewer = connection.current;
    const terminal = viewer?.terminal;
    if (!viewer || !terminal || !viewport.current) return;
    setTerminalFont(terminal, fontSize, fontFamily);
    resizeViewer(viewer, viewport.current);
  });
  useEffect(() => {
    applyFont();
  }, [fontSize, fontFamily]);

  // 远端电脑失联：终端流断了但画面还在，调暗后在底部说明（DeskStatePanes）；恢复后由上层换 key 重连。
  const computer = coreLink.computer;
  const lostFrame = Boolean(computer) && (status === "error" || status === "closed");
  const reclaimable = Boolean(takeover) && !exited && !lostFrame;
  const reclaim = useEffectEvent(() => void takeControl());
  useEffect(() => {
    if (!reclaimable) return;
    return registerReclaim({ reclaim, focused });
  }, [reclaimable, focused]);

  const banner = reclaimable && (
    <TakeoverBanner
      holder={takeover?.holder}
      undelivered={undelivered}
      reclaiming={taking}
      onReclaim={() => void takeControl()}
    />
  );
  const chrome: TerminalChrome = {
    grid: grid && <PaneGrid grid={grid} />,
    banner,
    footer: lostFrame && computer && (
      <PaneLostBar
        computer={computer.name}
        since={computer.since}
        retrying={computer.retrying}
        onRetry={computer.retry}
      />
    ),
    control: !exited && !lostFrame && (
      <ControlPill
        connection={status}
        writable={writable}
        owner={owner}
        holder={holder}
        taking={taking}
        onTake={() => void takeControl()}
        onRetry={retry}
      />
    ),
  };

  const view = (
    <section
      className="terminal-view"
      {...(viewportKey ? { "aria-label": title } : { "aria-labelledby": headingId })}
      {...focusHandlers}
    >
      {!viewportKey && (
        <>
          <Link {...workbenchLink(environmentId)}>全部终端</Link>
          <h1 id={headingId}>{title}</h1>
          <div className="core flex items-center gap-2">
            <code>{address}</code>
            {coreName && (
              <>
                <Separator orientation="vertical" className="h-3!" />
                <span>{coreName}</span>
              </>
            )}
          </div>
        </>
      )}
      {!frame && (
        <div className="terminal-control">
          {chrome.control}
          {chrome.grid}
        </div>
      )}
      {!frame && banner}
      {exited && status === "connecting" && (
        <p role="status" className="text-label text-text-3">
          进程在打开前已退出，没有保留画面。
        </p>
      )}
      {status === "unavailable" && !coreLink.lost && !exited && (
        <Alert variant="destructive">
          <AlertDescription>终端链接已失效。</AlertDescription>
        </Alert>
      )}
      {status === "closed" && !coreLink.lost && !exited && (
        <Alert variant="destructive">
          <AlertDescription>终端连接已断开。</AlertDescription>
        </Alert>
      )}
      {status === "error" && !coreLink.lost && !exited && (
        <Alert variant="destructive">
          <AlertDescription>打不开这个终端，确认电脑在线后重试。</AlertDescription>
        </Alert>
      )}
      {operationError && (
        <Alert
          variant="destructive"
          dismissLabel="关闭提示"
          onDismiss={() => setOperationError("")}
        >
          <AlertDescription>{operationError}</AlertDescription>
        </Alert>
      )}
      <div
        ref={viewport}
        className="terminal-viewport"
        data-lost={lostFrame || undefined}
        role="region"
        aria-label="终端画面"
        tabIndex={0}
        onScroll={(event) => {
          if (!scrollKey || !event.currentTarget.clientWidth) return;
          saveViewportPreference(`${scrollKey}:x`, event.currentTarget.scrollLeft);
          saveViewportPreference(`${scrollKey}:y`, event.currentTarget.scrollTop);
        }}
        onKeyDownCapture={(event) => {
          if (
            event.target !== event.currentTarget &&
            event.shiftKey &&
            event.key === "Escape" &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus();
          }
        }}
        onKeyDown={(event) => {
          if (writable && event.target === event.currentTarget && event.key === "Enter") {
            event.preventDefault();
            connection.current?.terminal?.focus();
          }
        }}
        onWheelCapture={(event) => {
          const element = event.currentTarget;
          const verticalRoom =
            event.deltaY < 0
              ? element.scrollTop > 0
              : element.scrollTop < element.scrollHeight - element.clientHeight;
          if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || verticalRoom)
            event.stopPropagation();
        }}
      >
        <div
          ref={host}
          onClickCapture={(event) => {
            // 终端中的 OSC 链接来自程序输出，由查看者自行复制处理。
            if (event.ctrlKey || event.metaKey) event.stopPropagation();
          }}
        />
      </div>
      {!frame && chrome.footer}
    </section>
  );
  return frame ? frame(chrome, view) : view;
}
