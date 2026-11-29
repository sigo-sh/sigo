import {
  createTerminalRenderer,
  terminalRendererSupported,
  type TerminalRenderer,
} from "@sigo/terminal-renderer/client";
import type { ScreenMirror } from "@sigo/terminal-host/client";
import { mountTerminalView, type TerminalView, type TerminalViewHost } from "@sigo/terminal-view";
import type {
  ControlHolder,
  TerminalControlEvent,
  TerminalGrid,
  TerminalReference,
} from "@sigo/terminals/contract";
import { Link } from "@tanstack/react-router";
import { HTTPError } from "ky";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Alert, AlertDescription, Separator } from "../../ui/index.ts";
import { useDesktopFocus } from "../desktop/desktop-focus.ts";
import { latencyTracer } from "../dev-hud/dev-hud-runtime.ts";
import {
  noteTerminalActivity,
  setTerminalVisibility,
  takeTerminalControl,
  terminalEvents,
} from "../environment/environment-api.ts";
import { remoteScreenPort } from "../environment/screen-channel.ts";
import { TerminalObservationError } from "../environment/terminal-observation-channel.ts";
import { useEnvironmentRenewing } from "../environment/use-environment.ts";
import { useAppearance, useResolvedTheme } from "../settings/appearance.ts";
import {
  currentTerminalLook,
  terminalFontFamily,
  terminalLook,
} from "../settings/terminal-appearance.ts";
import {
  readViewportPreference,
  saveViewportPreference,
} from "../settings/viewport-preferences.ts";
import { useCoreLink } from "./core-link.ts";
import { HostInput, type HostInputEvent } from "./host-control.ts";
import {
  noteMainProcessOutput,
  notePortInput,
  terminalRoute,
  type HostTerminalRoute,
} from "./host-terminal.ts";
import { LocalEcho } from "./local-echo.ts";
import {
  PaneControl,
  PaneGrid,
  PaneLostBar,
  TakeoverBanner,
  type PaneConnection,
} from "./pane-chrome.tsx";
import {
  settlePaneFocus,
  settleTerminalFocus,
  usePaneFocusRequest,
  useTerminalFocusRequest,
} from "./pane-requests.ts";
import { undeliveredKey } from "./pane-status.ts";
import { terminalClipboardWrite } from "./terminal-clipboard.ts";
import { terminalViewHost } from "./terminal-gestures.ts";
import { terminalFontReady } from "./terminal-surface.ts";
import {
  canWrite,
  dataCommand,
  enqueueCommand,
  type CommandResult,
  type ViewerCommands,
} from "./viewer-commands.ts";
import { useComputerClient } from "./workbench-context.ts";
import { workbenchLink } from "./workbench-links.ts";

type ViewStatus = PaneConnection;

/** 桌面本机的终端 Host 没有起来（握手报不可用）：窗格按打不开处理。 */
class TerminalHostUnavailable extends Error {
  constructor(reason: string) {
    super(`终端 Host 不可用：${reason}`);
    this.name = "TerminalHostUnavailable";
  }
}

/** 环境既没有 WebGPU 也没有 WebGL2：终端画不出来（SIGO-187 起没有主线程渲染器这条退路）。 */
class TerminalRendererUnavailable extends Error {
  constructor() {
    super("终端渲染器不可用：这个浏览器既没有 WebGPU 也没有 WebGL2");
    this.name = "TerminalRendererUnavailable";
  }
}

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
/** 排队的一段输入，带着按键延迟追踪 ID（开发面板关闭或不是按键时没有）。 */
interface PendingInput {
  value: string;
  trace?: number;
  /** Host 路径的语义化按键或鼠标事件（SIGO-186）：有它时送事件，`value` 只用于提示。 */
  event?: HostInputEvent;
}

interface ViewerConnection extends ViewerCommands {
  visible: boolean;
  visibilityRevision: number;
  requestedVisibility: boolean;
  reconnectOnShow?: boolean;
  disconnect: () => void;
  observeSize: (visible: boolean) => void;
  terminal?: TerminalView;
  /** 终端创建时的调色板；配色变了且没在操作时重连，按新配色重画。 */
  look?: ReturnType<typeof terminalLook>;
  targetGrid?: TerminalGrid;
  /** 接管回执到达前收到的输入：按顺序排队，拿到回执后原样送出，不丢也不重。 */
  pendingInput: PendingInput[];
  /** 正在请求隐式接管；期间的输入继续排队。 */
  taking?: boolean;
  /** 第一帧已画出。之前不接管：先按字宽算行列，也免得在画面出来前改尺寸。 */
  painted?: boolean;
  /** 本机最近一次确实拿到过输入权；别处接管时中间那条「无人操作」不清掉它，用来决定提示条是否出现。 */
  inputHeld?: boolean;
  /**
   * 终端 Host 路径（SIGO-180）：输入、粘贴、尺寸经端口直达 Host，接管时「接管 + 这次按键」连着发，
   * 不等 Companion 的回执。没有时走 Companion 的 HTTP 输入。
   */
  host?: HostInput;
  /** Host 路径的订阅（SIGO-181）：窗格隐藏时暂停推帧，显示时恢复（Host 先推整屏快照）。 */
  hostFeed?: { pause(): void; resume(): void; cell(width: number, height: number): void };
  /** 获得注意时视口还没排好版，接管留到排好版（逐帧重试）或下一次尺寸变化。 */
  attendOnResize?: boolean;
  attendRetries?: number;
}

/** 这一刻能直接写：Host 路径看 Host 的通道，否则看 Companion 的回执是否对得上当前代次。 */
/**
 * 窗格的画面交给 Rust 渲染器（ADR-0018）：页面共用一个渲染 Worker、一个 GPU 设备，没有 WebGPU 时回退 WebGL2；
 * 两者都没有时返回 undefined（调用方报「渲染器不可用」）。归调用方所有，窗格卸载时 dispose。
 */
async function hostTerminalRenderer(): Promise<TerminalRenderer | undefined> {
  if (!(await terminalRendererSupported())) return undefined;
  return createTerminalRenderer({
    onEvent(event) {
      if (event.kind === "error") console.error(`终端渲染器出错：${event.message}`);
      if (event.kind === "unavailable") console.error(`终端渲染器不可用：${event.reason}`);
    },
  });
}

function writable(viewer: ViewerConnection) {
  return viewer.host ? !viewer.signal.aborted && viewer.host.canWrite() : canWrite(viewer);
}

/** 两次控制事件里的接手方是不是同一方。 */
function sameHolder(left: ControlHolder | undefined, right: ControlHolder | undefined) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/** 外层窗格卡片当前表面（决策 0023）；不在卡片里（单个终端页）返回空串。 */
function cardSurface(container: HTMLElement | null) {
  const card = container?.closest<HTMLElement>('[data-slot="pane-card"]');
  return card ? getComputedStyle(card).getPropertyValue("--pane-card-surface").trim() : "";
}

/**
 * 这一端正被看着：页面在前台、窗口有焦点。获得注意时按本端尺寸接管（GLOSSARY「接管」，ADR-0016），
 * 同 tmux 的 `window-size latest`：尺寸跟最近被看着的一端走，看着的那一端不留白。
 * 窗格本身还要可见（后台保留的标签不算，ADR-0015），由调用方另查。
 */
function hasAttention() {
  return document.visibilityState === "visible" && document.hasFocus();
}

/** 接管后终端铺满视口：视口由窗格区撑开（不限高），行列按视口内尺寸和字宽算。 */
function preferredGrid(viewport: HTMLElement, terminal: TerminalView): TerminalGrid {
  const { width, height } = terminal.cellSize;
  if (!width || !height) return { cols: terminal.cols, rows: terminal.rows };
  // 扣掉画面四周的留白（host 的 p-2）。
  return {
    cols: Math.max(2, Math.floor((viewport.clientWidth - 16) / width)),
    rows: Math.max(2, Math.floor((viewport.clientHeight - 16) / height)),
  };
}

export function TerminalObserver({
  reference,
  title,
  coreName,
  onConnectionEnd,
  viewportKey,
  paneFontSize,
  frame,
  cardFocused,
  exited = false,
  paneId,
  onViewers,
  visible = true,
  retainCanvas = true,
  discardHidden,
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
  /** 布局窗格把尺寸和控制提示放进自己的标题栏；没有时（单个终端页）放在终端上方一行。 */
  frame?: (chrome: TerminalChrome, view: ReactNode) => ReactNode;
  /**
   * 外层窗格卡片是否焦点（决策 0023）：终端默认底色跟随卡片表面，焦点切换时整卡一起变亮。
   * 单个终端页没有卡片，不传。
   */
  cardFocused?: boolean;
  /**
   * 进程已退出（目录里的终端已结束）：不再连接，保留看着它退出时的最后一帧，不显示控制提示和断线提示；
   * 退出条由窗格给出。
   */
  exited?: boolean;
  /** 布局窗格的 id：新建终端后或弹窗取消时，主区经 requestPaneFocus 把 DOM 焦点交给这个窗格的终端。 */
  paneId?: string;
  /** 在场投影（SIGO-115）：除了本机这一方，此刻还有谁开着这个终端；断开或卸下时报空。 */
  onViewers?: (viewers: readonly ControlHolder[]) => void;
  visible?: boolean;
  /** 隐藏时是否保留画布像素；后台预算装不下时只留仿真状态和查看流。 */
  retainCanvas?: boolean;
  discardHidden?: (() => void) | undefined;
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
  // core 实际的行列：来自终端流的 resize 事件，不按本地画布推算。
  const [grid, setGrid] = useState<TerminalGrid>();
  const [operationError, setOperationError] = useState("");
  // 别的设备刚输入过：标题栏写「<设备名> 刚输入过」，本机持有输入时再挂一条提示。10 秒或本机输入后收起。
  const [notice, setNotice] = useState<{ holder: ControlHolder | undefined; banner: boolean }>();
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
  // 视口在画面出来前是隐藏的（聚焦不上），焦点请求留到开始查看后再兑现。
  const viewing = status === "viewing";
  useEffect(() => {
    if (!viewportKey && viewing) focusStandalone();
  }, [viewportKey, terminalFocusRequested, viewing]);

  // 主区请这个窗格拿焦点（新建出来的窗格、弹窗取消后交还）：聚焦终端视口，撤掉请求。
  useEffect(() => {
    if (!focusRequested || !paneId || !viewing || !visible) return;
    viewport.current?.focus({ preventScroll: true });
    settlePaneFocus(paneId);
  }, [focusRequested, paneId, viewing, visible]);

  function syncControl(viewer: ViewerConnection) {
    reportViewers(viewer.visible ? (viewer.control?.viewers ?? []) : []);
  }

  /**
   * 持有输入权时按视口重发尺寸。`force`：同样的尺寸也再发一次。外部客户端（Herdr app、`hc attach`）
   * 改了 PTY 尺寸时本机的租约还在、目标尺寸没变，不重发就拿不回来。
   */
  function resizeViewer(viewer: ViewerConnection, element: HTMLElement, force = false) {
    if (!viewer.visible || !viewer.terminal || !writable(viewer) || !element.clientWidth) return;
    const grid = preferredGrid(element, viewer.terminal);
    if (!force && grid.cols === viewer.targetGrid?.cols && grid.rows === viewer.targetGrid.rows)
      return;
    viewer.targetGrid = grid;
    if (viewer.host) return viewer.host.resize(grid);
    void enqueueCommand(viewer, { kind: "resize", ...grid }).then((result) => {
      if (result !== "accepted" && viewer.targetGrid === grid) delete viewer.targetGrid;
      if (result === "unknown" && connection.current === viewer) {
        syncControl(viewer);
        setOperationError("没能确认终端尺寸，重新输入后再试。");
      }
    });
  }

  /** 接管回执到达前排队的输入按序送出；已有的排队先送，之后到达的输入会接在这条队列后面。 */
  function flushInput(viewer: ViewerConnection) {
    const values = viewer.pendingInput.splice(0);
    for (const { value, trace } of values) {
      const command = dataCommand(value);
      if (command) {
        void enqueueCommand(viewer, command, trace).then((result) =>
          reportInput(viewer, result, value),
        );
      }
    }
  }

  /**
   * 隐式接管：先按本页尺寸接管，拿到回执后再送出排队的输入。输入或获得注意时调用。
   * 获得注意的那次开始时没有排队输入：失败不提示；期间用户按了键，就立刻按这次输入再接管一次
   * （注意触发的接管可能撞上可见序号刷新的旧代次，不能让用户的按键等到下一次控制事件）。
   */
  async function acquireInput(viewer: ViewerConnection) {
    if (viewer.host) return acquireHostInput(viewer, viewer.host);
    const element = viewport.current;
    if (
      viewer.taking ||
      !viewer.visible ||
      !viewer.control ||
      (viewer.control.visibilityRevision ?? 0) < viewer.visibilityRevision ||
      !viewer.terminal ||
      !element?.clientWidth ||
      viewer.signal.aborted
    )
      return;
    viewer.taking = true;
    const revision = viewer.visibilityRevision;
    const forAttention = !viewer.pendingInput.length;
    let retry = false;
    if (!forAttention) setOperationError("");
    const grid = preferredGrid(element, viewer.terminal);
    try {
      const receipt = await takeTerminalControl(viewer.client, viewer.control, grid, viewer.signal);
      if (viewer.signal.aborted || !viewer.visible || viewer.visibilityRevision !== revision)
        return;
      viewer.receipt = receipt;
      viewer.targetGrid = grid;
      viewer.inputHeld = true;
      syncControl(viewer);
      flushInput(viewer);
    } catch (error) {
      if (
        viewer.signal.aborted ||
        !viewer.visible ||
        viewer.visibilityRevision !== revision ||
        !viewer.pendingInput.length
      )
        return;
      if (forAttention) {
        retry = true;
        return;
      }
      setOperationError(
        error instanceof HTTPError && error.response.status === 409
          ? "输入权刚被别的设备占用了，请再输入一次。"
          : "没能取得输入权，请重试。",
      );
    } finally {
      viewer.taking = false;
      if (
        viewer.visible &&
        viewer.pendingInput.length &&
        (retry || viewer.visibilityRevision !== revision)
      )
        void acquireInput(viewer);
    }
  }

  /** Host 路径上送一段输入；持有回执时顺带（节流）让 Companion 记一笔「经 Sigo 输入」。 */
  function sendHostInput(
    viewer: ViewerConnection,
    link: HostInput,
    value: string,
    trace?: number,
    event?: HostInputEvent,
  ) {
    // 语义化按键 / 鼠标（SIGO-186）由 Host 编码，渲染端不知道字节数，计一次输入、0 字节。
    const bytes = event ? (link.sendEvent(event, value, trace), 0) : link.send(value, trace);
    if (!event && !bytes) return;
    notePortInput(bytes);
    const { control, receipt } = viewer;
    if (control && receipt && link.activityDue(performance.now()))
      void noteTerminalActivity(viewer.client, { ...control, ...receipt }, viewer.signal).catch(
        () => undefined,
      );
  }

  /**
   * Host 路径上的隐式接管（SIGO-180）：先让 Host 按本页尺寸接管，排队的输入紧跟着上同一条端口，Host 按序
   * 写给 core；同时向 Companion 委托接管，由它照常仲裁（代次、在场、收回别处的持有）。Companion 拒绝时放开
   * Host 的通道。判断条件与 HTTP 路径相同。
   */
  async function acquireHostInput(viewer: ViewerConnection, link: HostInput) {
    const element = viewport.current;
    const control = viewer.control;
    if (
      viewer.taking ||
      !viewer.visible ||
      !control ||
      (control.visibilityRevision ?? 0) < viewer.visibilityRevision ||
      !viewer.terminal ||
      !element?.clientWidth ||
      viewer.signal.aborted
    )
      return;
    viewer.taking = true;
    const revision = viewer.visibilityRevision;
    const queued = viewer.pendingInput.splice(0);
    const forAttention = !queued.length;
    if (!forAttention) setOperationError("");
    const grid = preferredGrid(element, viewer.terminal);
    link.take(grid, control.generation);
    viewer.targetGrid = grid;
    const sentBefore = link.sent;
    for (const { value, trace, event } of queued) sendHostInput(viewer, link, value, trace, event);
    try {
      const receipt = await takeTerminalControl(viewer.client, control, grid, viewer.signal, {
        delegated: true,
      });
      if (viewer.signal.aborted || !link.attached) return;
      viewer.receipt = receipt;
      viewer.inputHeld = true;
      if (viewer.visible && viewer.visibilityRevision === revision) syncControl(viewer);
    } catch (error) {
      if (viewer.signal.aborted) return;
      link.release();
      if (viewer.targetGrid === grid) delete viewer.targetGrid;
      // 获得注意的那次接管失败不提示，除非期间用户已经输入过。
      if (forAttention && link.sent === sentBefore) return;
      setOperationError(
        error instanceof HTTPError && error.response.status === 409
          ? "输入权刚被别的设备占用了，请再输入一次。"
          : "没能取得输入权，请重试。",
      );
    } finally {
      viewer.taking = false;
      if (viewer.visible && viewer.pendingInput.length) void acquireInput(viewer);
    }
  }

  /**
   * 获得注意：按本端尺寸接管；已持有输入权时重发尺寸，把外部客户端改走的尺寸拿回来。
   * 后台保留的视图（窗格不可见，ADR-0015）不接管。
   */
  function claimSize(viewer: ViewerConnection) {
    const element = viewport.current;
    if (
      !element ||
      !viewer.visible ||
      host.current?.closest("[hidden]") ||
      !viewer.painted ||
      !viewer.control ||
      !hasAttention()
    )
      return;
    if (writable(viewer)) return resizeViewer(viewer, element, true);
    // 视口还没排好版（刚进入查看态、窄到放不下几格）：按它接管会把 PTY 改成 2×2，等下一次尺寸变化再接管。
    const { width, height } = viewer.terminal?.cellSize ?? { width: 0, height: 0 };
    if (!width || element.clientWidth < 16 + 4 * width || element.clientHeight < 16 + 2 * height) {
      // 逐帧再看（最多约一秒），排好版就接管；仍放不下就等下一次尺寸变化。
      viewer.attendOnResize = true;
      const retries = (viewer.attendRetries ?? 0) + 1;
      viewer.attendRetries = retries;
      if (retries <= 60)
        requestAnimationFrame(() => {
          if (!viewer.signal.aborted && viewer.attendOnResize) claimSize(viewer);
        });
      return;
    }
    viewer.attendOnResize = false;
    viewer.attendRetries = 0;
    void acquireInput(viewer);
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
  const reportHostInput = useEffectEvent(reportInput);
  // Host 报 core 拒绝接管（终端不在或已结束）：与 HTTP 路径接管失败同一句提示。
  const hostRefused = useEffectEvent(() => setOperationError("没能取得输入权，请重试。"));
  // 别处输入后写提示；只在进入「对方」或换人时提示，初次快照不算「刚输入过」。
  function applyControl(viewer: ViewerConnection, event: TerminalControlEvent) {
    if ((event.visibilityRevision ?? 0) < viewer.visibilityRevision) return;
    const previous = viewer.control;
    const hadInput = viewer.inputHeld === true || previous?.owner === "self" || !!viewer.receipt;
    const changed =
      event.owner === "other" &&
      previous !== undefined &&
      (previous.owner !== "other" ||
        previous.generation !== event.generation ||
        !sameHolder(previous.holder, event.holder));
    viewer.control = event;
    // Host 路径：本机不再持有（别处接管、租约被收回）就放开 Host 的通道（SIGO-180）。
    viewer.host?.onControl(event);
    if (event.owner === "self") viewer.inputHeld = true;
    if (changed) {
      setNotice({ holder: event.holder, banner: hadInput });
      // 提示条已经说明了，不再叠「输入没有发出」。
      if (hadInput) setOperationError("");
      viewer.inputHeld = false;
    } else if (event.owner !== "other") {
      setNotice(undefined);
      setUndelivered(undefined);
    }
    // 别人持有输入时，本地旧回执已经作废；留着会在下一次提示里误判「本机刚输入过」。
    if (event.owner !== "self") {
      delete viewer.receipt;
      delete viewer.targetGrid;
    }
    syncControl(viewer);
    if (viewer.visible && (event.visibilityRevision ?? 0) > (previous?.visibilityRevision ?? 0)) {
      // 切回这个标签、服务端确认了新的可见序号：有排队输入就接管送出，没有也算获得注意（ADR-0016）。
      if (viewer.pendingInput.length) void acquireInput(viewer);
      else claimSize(viewer);
    }
  }

  function syncVisibility(viewer: ViewerConnection, streamId: string) {
    if (viewer.requestedVisibility === viewer.visible) return;
    const revision = ++viewer.visibilityRevision;
    viewer.requestedVisibility = viewer.visible;
    const before = viewer.control;
    void setTerminalVisibility(
      viewer.client,
      streamId,
      revision,
      viewer.visible,
      viewer.signal,
    ).then(
      (event) => {
        if (
          !viewer.signal.aborted &&
          revision === viewer.visibilityRevision &&
          viewer.control === before
        )
          applyControl(viewer, event);
      },
      () => {
        if (viewer.signal.aborted || revision !== viewer.visibilityRevision) return;
        if (viewer.visible) setStatus("error");
        else if (discardHidden) discardHidden();
        else viewer.reconnectOnShow = true;
        viewer.disconnect();
      },
    );
  }

  const noteControl = useEffectEvent((viewer: ViewerConnection, event: TerminalControlEvent) => {
    syncVisibility(viewer, event.streamId);
    applyControl(viewer, event);
  });
  const visibilityAtMount = useEffectEvent(() => visible);
  const retainCanvasAtMount = useEffectEvent(() => retainCanvas);
  useEffect(() => {
    connection.current?.terminal?.setRetainCanvas(retainCanvas);
  }, [retainCanvas]);
  const expireHidden = useEffectEvent((viewer: ViewerConnection) => {
    if (discardHidden) discardHidden();
    else viewer.reconnectOnShow = true;
  });
  const applyVisibility = useEffectEvent(() => {
    const viewer = connection.current;
    if (!viewer || viewer.visible === visible) return;
    if (visible && viewer.reconnectOnShow) {
      setStatus("connecting");
      setAttempt((current) => current + 1);
      return;
    }
    if (viewer.signal.aborted) return;
    viewer.visible = visible;
    if (!visible) {
      for (const { trace } of viewer.pendingInput.splice(0)) latencyTracer().abandon(trace);
      delete viewer.receipt;
      delete viewer.targetGrid;
      // 后台保留（ADR-0015）：Host 的通道留着维持 PTY 尺寸，不再写；回到前台要重新接管。
      viewer.host?.suspend();
    }
    if (visible) viewer.hostFeed?.resume();
    else viewer.hostFeed?.pause();
    viewer.terminal?.setVisible(visible);
    viewer.observeSize(visible);
    syncControl(viewer);
    if (viewer.control) syncVisibility(viewer, viewer.control.streamId);
  });
  useLayoutEffect(() => {
    applyVisibility();
  }, [visible]);
  const startExited = useEffectEvent(() => exited);
  const updateSize = useEffectEvent(resizeViewer);
  const attend = useEffectEvent(claimSize);
  const currentFontSize = useEffectEvent(() => fontSize);
  /** `keyAt`：按键的 DOM 事件时间，开发面板打开时作为延迟追踪起点。 */
  /** `event`：Host 路径上的语义化按键或鼠标（SIGO-186），由 Host 编码；这时 `value` 只是打出的字。 */
  const sendRawInput = useEffectEvent(
    (viewer: ViewerConnection, value: string, keyAt?: number, event?: HostInputEvent) => {
      if (!visible || !viewer.visible || host.current?.closest("[hidden]")) return;
      // 松开（kitty 报事件类型用）不算输入：只在已持有输入权时随手送出，不接管、不排队、不动提示。
      if (event?.key?.action === "release") {
        if (viewer.host?.canWrite()) sendHostInput(viewer, viewer.host, value, undefined, event);
        return;
      }
      const command = event ? undefined : dataCommand(value);
      if (!event && !command) {
        setOperationError("输入太长，分几次发。");
        return;
      }
      setNotice(undefined);
      setUndelivered(undefined);
      const trace = keyAt === undefined ? undefined : latencyTracer().begin(viewer, keyAt);
      // Host 路径：接管中直接投进端口；否则排队，接管时与「接管」连着发出（不等回执）。
      if (viewer.host?.canWrite()) {
        sendHostInput(viewer, viewer.host, value, trace, event);
      } else if (!viewer.host && command && canWrite(viewer)) {
        // 已有输入权就直接送；否则先排队，接管回执到了再按顺序送。
        void enqueueCommand(viewer, command, trace).then((result) =>
          reportInput(viewer, result, value),
        );
      } else {
        if (viewer.pendingInput.length >= 64) {
          latencyTracer().abandon(trace);
          return;
        }
        viewer.pendingInput.push({
          value,
          ...(trace !== undefined && { trace }),
          ...(event && { event }),
        });
        void acquireInput(viewer);
      }
    },
  );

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
      visible: visibilityAtMount(),
      visibilityRevision: 0,
      requestedVisibility: !viewportKey,
      disconnect: endConnection,
      observeSize,
      tail: Promise.resolve(),
      queued: 0,
      pendingInput: [],
    };
    connection.current = viewer;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let restoreViewport = !!scrollKey;
    const scrollLeft = readViewportPreference(scrollKey && `${scrollKey}:x`, 0);
    const scrollTop = readViewportPreference(scrollKey && `${scrollKey}:y`, 0);
    let restoreHistory = readViewportPreference(historyKey, 0);
    let restoringHistory = false;
    let releaseRenderer: (() => void) | undefined;

    function restoreScroll() {
      if (!restoreViewport || !viewer.terminal || !container?.clientWidth) return;
      restoreViewport = false;
      container.scrollTo(scrollLeft, scrollTop);
    }

    function scheduleResize() {
      if (!viewer.visible) return;
      restoreScroll();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!container) return;
        if (viewer.attendOnResize) attend(viewer);
        else updateSize(viewer, container);
      }, 120);
    }
    /**
     * 窗口重新获得焦点、页面回到前台：按本端尺寸接管。只在切换这一下，不轮询；窗格尺寸变化不算
     * （被接手后标题栏下挂提示条也会改窗格高度，算了就会抢回来）。
     */
    function onAttention() {
      attend(viewer);
    }
    function onVisibility() {
      if (document.visibilityState === "visible") onAttention();
    }
    const resizeObserver = new ResizeObserver(scheduleResize);
    function observeSize(visible: boolean) {
      if (visible && container) {
        resizeObserver.observe(container);
        window.addEventListener("resize", scheduleResize);
      } else {
        clearTimeout(resizeTimer);
        resizeObserver.disconnect();
        window.removeEventListener("resize", scheduleResize);
      }
    }
    observeSize(viewer.visible);
    // 隐藏的保留视图也挂着：接管时另查窗格可见（claimSize）。
    window.addEventListener("focus", onAttention);
    document.addEventListener("visibilitychange", onVisibility);

    function endConnection() {
      controller.abort();
      delete viewer.control;
      updateControl(viewer);
      onConnectionEnd();
    }

    /** 首个尺寸事件到达时挂上终端视图。挂上不抢焦点：用户点选或在视口按 Enter 后才进入键盘输入。 */
    function mount(
      element: HTMLDivElement,
      grid: TerminalGrid,
      model: ScreenMirror,
      renderer: TerminalRenderer,
      host: TerminalViewHost,
    ) {
      const { look, theme, fontFamily } = currentTerminalLook();
      const view = mountTerminalView(element, {
        ...grid,
        appearance: { fontSize: currentFontSize(), fontFamily, theme },
        label: "终端输入",
        // Host 路径：按键与鼠标发语义化事件，由 Host 按终端此刻的模式编码（SIGO-186）。
        ...(model && { model, inputEvents: true }),
        ...(renderer && { renderer }),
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
      view.setRetainCanvas(retainCanvasAtMount());
      view.setVisible(viewer.visible);
      // 只转发用户输入；终端对查询序列的自动回复（reply）不是输入，不触发接管。输入法组合不发事件。
      // 指针派生的输入（鼠标上报、全屏程序里滚轮换成的方向键）不算有意输入（GLOSSARY「接管」）：
      // 本机已持有输入权才送，否则丢弃，不接管、不改 PTY 尺寸。
      view.on("input", ({ kind, data, at, key, mouse }) => {
        if ((kind === "mouse" || kind === "wheel") && !writable(viewer)) return;
        const event: HostInputEvent | undefined = key ? { key } : mouse ? { mouse } : undefined;
        sendRawInput(viewer, data, kind === "key" ? at : undefined, event);
      });
      // 焦点上报（SIGO-193）：输入框得到 / 失去焦点交给 Host，程序开了 DEC 1004 时收到 CSI I / O。
      view.on("focus", (focused) => viewer.host?.setFocus(focused));
      reportCell(view);
      if (historyKey) {
        view.on("scroll", ({ offset }) => {
          if (restoringHistory) return;
          restoreHistory = 0;
          if (viewer.visible) saveViewportPreference(historyKey, offset);
        });
      }
      return view;
    }

    /** 格子的设备像素报给 Host（SIGO-193）：kitty 图片按它换算，接管时经 FACTS 告诉 core。 */
    function reportCell(view: TerminalView) {
      const { width, height } = view.cellSize;
      const ratio = window.devicePixelRatio || 1;
      viewer.hostFeed?.cell(width * ratio, height * ratio);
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

    /** 画面出来了：首帧时进入查看态、恢复滚动位置并按本端尺寸接管。 */
    function painted() {
      if (viewer.painted) return;
      viewer.painted = true;
      setStatus("viewing");
      restoreScroll();
      attend(viewer);
    }

    /**
     * Host 路径（SIGO-179）：画面来自终端 Host 的差分帧，镜像交给视图画；尺寸帧即 core 的实际行列。
     * SIGO-181：推帧跟随显示帧节拍；窗格隐藏时暂停订阅（不收帧，也就没有后台输出上限的问题），显示时恢复拿整屏；
     * 回看历史由镜像按需向 Host 拉取。
     */
    function observeHost(
      element: HTMLDivElement,
      route: HostTerminalRoute,
      renderer: TerminalRenderer,
    ) {
      const { mirror, subscription } = route.observe(
        { coreId, address },
        {
          history() {
            if (signal.aborted || !viewer.terminal) return;
            viewer.terminal.refresh();
            restoreHistoryOffset(viewer.terminal);
          },
          control(state) {
            if (signal.aborted) return;
            viewer.host?.onHostControl(state);
            if (state === "unavailable") hostRefused();
          },
          written: (seq, at) => viewer.host?.onWritten(seq, at),
          images() {
            if (!signal.aborted) viewer.terminal?.refresh();
          },
          clipboard(text) {
            if (signal.aborted) return;
            const allowed = terminalClipboardWrite(text, {
              paneFocused: viewer.terminal?.hasFocus() ?? false,
              windowFocused: document.hasFocus(),
              visible: viewer.visible && !host.current?.closest("[hidden]"),
            });
            // 写失败（浏览器不给权限）不打扰用户：程序那边本来就收不到回执。
            if (allowed !== undefined)
              void navigator.clipboard?.writeText(allowed).catch(() => undefined);
          },
          unsent: (seq) => viewer.host?.onUnsent(seq),
          frame(frame, _bytes, buffer) {
            if (signal.aborted) return;
            // 同一份差分帧原样转给渲染 Worker（转移，不拷贝）；主线程镜像只供输入层读模式与光标。
            renderer.pushFrame(buffer);
            const grid = mirror.getDimensions();
            const terminal = viewer.terminal;
            if (frame.kind === "size") {
              viewer.host?.onScreenResize();
              setGrid(grid);
              if (terminal) terminal.resize(grid.cols, grid.rows);
              return;
            }
            const tracer = latencyTracer();
            const echoed = tracer.echo(viewer, performance.now());
            // 预测回显（SIGO-191）先按新屏幕核对，视图 refresh 时与这一帧同一任务推出图层。
            viewer.host?.onScreenFrame();
            if (terminal) {
              terminal.refresh();
              restoreHistoryOffset(terminal);
            } else {
              setGrid(grid);
              mount(element, grid, mirror, renderer, terminalViewHost(subscription, mirror));
            }
            if (echoed.length)
              requestAnimationFrame(() => tracer.painted(echoed, performance.now()));
            painted();
          },
          end(reason) {
            if (signal.aborted) return;
            if (!viewer.visible) expireHidden(viewer);
            if (reason === "unavailable") return setStatus("unavailable");
            setStatus(reason === "closed" ? "closed" : "error");
            endConnection();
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
          accepted: (value) => reportHostInput(viewer, "accepted", value),
          unsent: (value) => reportHostInput(viewer, "unsent", value),
        },
        echo,
      );
      signal.addEventListener("abort", () => echo.dispose(), { once: true });
      if (!viewer.visible) subscription.pause();
      signal.addEventListener("abort", subscription, { once: true });
      // 渲染器跟视图同生命周期（卸下时释放），不随连接结束：远端电脑失联时最后一帧要留着调暗（DeskStatePanes）。
      releaseRenderer = () => renderer.dispose();
    }

    async function observe(element: HTMLDivElement) {
      await terminalFontReady();
      if (signal.aborted) return;
      const route = await terminalRoute(client.target.via === "local", () =>
        remoteScreenPort(client),
      );
      if (signal.aborted) return;
      // 只走 Host（桌面本机 SIGO-183、浏览器与中继 SIGO-189）：Host 不可用时报错，没有带输出的旧链路可退。
      if (route.kind === "unavailable") throw new TerminalHostUnavailable(route.reason);
      const renderer = await hostTerminalRenderer();
      if (signal.aborted) {
        renderer?.dispose();
        return;
      }
      if (!renderer) throw new TerminalRendererUnavailable();
      observeHost(element, route.route, renderer);
      // Companion 的流只带控制事件（接管、在场），不带终端输出（`output: false`，桌面主进程也只转发这种流）。
      for await (const event of terminalEvents(
        client,
        { environmentId, coreId, address },
        signal,
        Boolean(viewportKey),
        { output: false },
      )) {
        if (signal.aborted) break;
        if (event.kind === "control") {
          const first = !viewer.control;
          noteControl(viewer, event);
          scheduleResize();
          // 窗格刚挂上（打开、切到这个标签）就是获得注意；之后的控制事件（别处接手）不抢回。
          // 画面还没出来时等第一帧再接管（要按字宽算行列）。
          if (first) attend(viewer);
        } else if (event.kind === "data") {
          // 尺寸以 Host 的尺寸帧为准；万一流里带了输出也只记数不画（开发面板「经主进程的输出」应恒为 0）。
          noteMainProcessOutput(atob(event.data).length);
        }
      }
      if (!signal.aborted) {
        if (!viewer.visible) expireHidden(viewer);
        setStatus("closed");
        endConnection();
      }
    }

    void observe(element).catch((error: unknown) => {
      if (signal.aborted) return;
      // 终端 Host 或渲染器不可用（没有原生模块、浏览器没有 WebGPU/WebGL2 等）：说清原因，不让人以为是电脑离线。
      if (error instanceof TerminalHostUnavailable || error instanceof TerminalRendererUnavailable)
        setOperationError(error.message);
      if (!viewer.visible) expireHidden(viewer);
      if (
        (error instanceof HTTPError && error.response.status === 404) ||
        (error instanceof TerminalObservationError && error.status === 404)
      ) {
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
      window.removeEventListener("focus", onAttention);
      document.removeEventListener("visibilitychange", onVisibility);
      connection.current = null;
      if (historyKey && viewer.terminal && !restoreHistory)
        saveViewportPreference(historyKey, viewer.terminal.getScroll().offset);
      viewer.terminal?.dispose();
      releaseRenderer?.();
      element.replaceChildren();
    };
  }, [
    client,
    environmentId,
    coreId,
    address,
    attempt,
    onConnectionEnd,
    scrollKey,
    historyKey,
    viewportKey,
  ]);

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

  // 终端配色随外观偏好和主题：重连拿新快照，按新配色重画（就地换色要重建终端状态，画面会清空）。
  // 持有输入权时也重连：重连后窗格挂上即获得注意，按本端尺寸重新接管（ADR-0016）。
  // 正在接管、有排队输入时不重连，免得丢掉这次输入；下次换色或打开时再换。
  const look = terminalLook(appearance, useResolvedTheme());
  const repaintForLook = useEffectEvent(() => {
    const viewer = connection.current;
    if (visible && viewer?.terminal && viewer.look !== look && !viewer.taking) retry();
  });
  useEffect(() => {
    repaintForLook();
  }, [look, visible]);

  // 字体和字号就地改渲染器。未持有输入权时只缩放本地画面，不发尺寸，电脑上的 PTY 不变；
  // 持有输入权时按新字宽重算行列并发尺寸（resizeViewer 只在可写时发）。
  const applyFont = useEffectEvent(() => {
    const viewer = connection.current;
    const terminal = viewer?.terminal;
    if (!visible || !viewer || !terminal || !viewport.current) return;
    terminal.setAppearance({ fontSize, fontFamily });
    // 格子像素跟着变（SIGO-193）：kitty 图片按新格子换算。
    const ratio = window.devicePixelRatio || 1;
    viewer.hostFeed?.cell(terminal.cellSize.width * ratio, terminal.cellSize.height * ratio);
    resizeViewer(viewer, viewport.current);
  });
  useEffect(() => {
    applyFont();
  }, [fontSize, fontFamily, visible]);

  // 焦点换窗格时只换终端默认底色（renderer），不重建终端、不清屏。
  const applyCardSurface = useEffectEvent(() => {
    const container = viewport.current;
    const terminal = connection.current?.terminal;
    const surface = cardSurface(container);
    if (!visible || !container || !terminal || !surface) return;
    terminal.setSurface(surface);
    container.style.setProperty("--surface-terminal", surface);
  });
  useEffect(() => {
    applyCardSurface();
  }, [cardFocused, visible]);

  // 远端电脑失联：终端流断了但画面还在，调暗后在底部说明（DeskStatePanes）；恢复后由上层换 key 重连。
  const computer = coreLink.computer;
  const lostFrame = Boolean(computer) && (status === "error" || status === "closed");
  // 别的设备刚输入过：提示 10 秒后收起；本机再输入也会立刻收起。
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      setNotice(undefined);
      setUndelivered(undefined);
    }, 10_000);
    return () => clearTimeout(timer);
  }, [notice]);
  const banner = notice?.banner && !exited && !lostFrame && (
    <TakeoverBanner holder={notice.holder} undelivered={undelivered} />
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
      <PaneControl connection={status} otherInput={notice} onRetry={retry} />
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
        <p role="status" className="text-label text-fg-subtle">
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
          // 输入法占用的按键不退回视口。Safari 取消组合的 Esc 晚于 compositionend 到达，isComposing 已是 false，
          // 视图的组合状态此时也已结束，只剩 keyCode 229 可认（与视图输入层的判断一致）。
          const imeKey = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
          if (
            event.target !== event.currentTarget &&
            event.shiftKey &&
            event.key === "Escape" &&
            !imeKey
          ) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus();
          }
        }}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && event.key === "Enter") {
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
        {/* 链接的 ⌘ / Ctrl + 点击交给视图打开：视图只开白名单协议、不带 opener（故事 25）。 */}
        <div ref={host} className="w-max p-2" />
      </div>
      {!frame && chrome.footer}
    </section>
  );
  return frame ? frame(chrome, view) : view;
}
