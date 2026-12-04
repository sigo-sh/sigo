import {
  ImagePasteFailure,
  terminalImageNotice,
  terminalImagePasteResult,
} from "@sigo/terminals/client";
import {
  MAX_TERMINAL_INPUT_BYTES,
  TERMINAL_RECORDS_PATH,
  type ControlHolder,
  type TerminalGrid,
} from "@sigo/terminals/contract";
import { requireNativeView } from "expo";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type Dispatch,
  type Ref,
  type SetStateAction,
} from "react";
import {
  AccessibilityInfo,
  AppState,
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { fromByteArray } from "react-native-quick-base64";

import { EnvironmentError } from "./environment-api.ts";
import {
  findMachineForCore,
  resolveTerminalConnectionIssue,
} from "./environment/connection-scope.ts";
import type { EnvironmentConnection } from "./environment/connection.ts";
import type { MobileEnvironmentProjectionState } from "./environment/environment-projection.ts";
import { AccessRefused, type AccessRefusal } from "./environment/join.ts";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { TerminalDetailHeader } from "./split/terminal-detail-header.tsx";
import {
  InputRejected,
  openTerminalChannel,
  TakeRefused,
  type ChannelControl,
  type TerminalChannel,
} from "./terminal-channel.ts";
import {
  startTerminalClipboard,
  type TerminalClipboardOperation,
  type TerminalImagePaste,
} from "./terminal-clipboard-operation.ts";
import { TerminalConnectionBanner } from "./terminal-connection-banner.tsx";
import { insertClipboardText, type DraftSelection } from "./terminal-draft-selection.ts";
import { legacyControlKeys } from "./terminal-keys.ts";
import { terminalPlaceSubtitle, type TerminalLink, type TerminalPlace } from "./terminal-link.ts";
import { meterClock, meterTerminal, type TerminalMeter } from "./terminal-metrics.ts";
import { terminalObserverStyles as styles } from "./terminal-observer-styles.ts";
import { holderLabel, TerminalOtherInput } from "./terminal-other-input.tsx";
import { TerminalSystemPaste } from "./terminal-system-paste.tsx";
import { TerminalToolsMenu } from "./terminal-tools-menu.tsx";
import { TerminalViewportScroll } from "./terminal-viewport-scroll.tsx";
import { viewportSize } from "./terminal-viewport.ts";
import {
  Button,
  Callout,
  ChatComposer,
  createTerminalModeTracker,
  DEFAULT_TERMINAL_MODES,
  Divider,
  Spinner,
  StatePanel,
  Tag,
  TerminalKeyBar,
  type TerminalModes,
} from "./ui/index.ts";

interface GridMetrics extends TerminalGrid {
  cellWidth: number;
  cellHeight: number;
  pixel: number;
}

interface TerminalSurface {
  write(data: string): Promise<void>;
  viewportText(): Promise<string>;
}

/** 手里正在进行的请求：接管、调整尺寸或发送。 */
type Operation = "take" | "resize" | "send";

/** 经数据通道发出的写入：终端字节或已持有输入权时的改尺寸。 */
type ChannelCommand = { kind: "data"; bytes: Uint8Array } | ({ kind: "resize" } & TerminalGrid);

interface Viewer {
  attemptId: number;
  signal: AbortSignal;
  streamId?: string;
  firstFrameReceived: boolean;
  cancelClipboard?: () => void;
  /** 这个终端页的数据通道（ADR-0028），打开后才有。 */
  channel?: TerminalChannel;
  control?: ChannelControl;
  /** 本页接管回执里的代次；写入带它，与控制状态的代次一致才算持有输入权。 */
  heldEpoch?: number;
  targetGrid?: TerminalGrid;
  preferredGrid?: TerminalGrid;
  pending?: Operation;
  /** 接管生效后要发送一次的草稿。 */
  resend?: string;
  /** 硬件键盘直接打进终端、还没发出去的字节（按序合并，一次只发一个请求）。 */
  keys?: number[];
  /** 本机最近一次确实拿到过输入权；别处接管时中间那条「无人操作」不清掉它。 */
  inputHeld?: boolean;
  /** 开发构建的首屏与发送读数。 */
  meter?: TerminalMeter;
  /** 最近一次点「发送回复」的时刻（读数从点按算起，含隐式接管）。 */
  draftAt?: number;
}

function writable(viewer: Viewer) {
  return (
    !viewer.signal.aborted &&
    viewer.firstFrameReceived &&
    viewer.control?.owner === "self" &&
    viewer.control.epoch === viewer.heldEpoch
  );
}

/** 两次控制事件里的接手方是不是同一方。 */
function sameHolder(left: ControlHolder | undefined, right: ControlHolder | undefined) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

const NativeTerminal = requireNativeView<{
  readOnly: boolean;
  style: ViewStyle;
  theme: { background: string; foreground: string; cursorColor: string };
  ref: Ref<TerminalSurface>;
  onResize: (event: { nativeEvent: GridMetrics }) => void;
  onTextSelection: (event: { nativeEvent: { text: string } }) => void;
  onInput: (event: { nativeEvent: { data: string } }) => void;
}>("ExpoLibghostty");

const initialViewport = { width: 160, height: 96 };
const statusLabels = {
  connecting: "Opening terminal…",
  observing: "",
  disconnected: "Connection lost.",
  unavailable: "Terminal link unavailable.",
  failed: "Could not open terminal. Check your connection and try again.",
};

function fitsGrid(current: TerminalGrid | undefined, grid: TerminalGrid) {
  return current?.cols === grid.cols && current.rows === grid.rows;
}

export function TerminalObserver({
  link,
  environment,
  environmentState,
  active = true,
  title,
  place,
  hint,
  draft,
  setDraft,
  replyUnconfirmed,
  setReplyUnconfirmed,
  clipboardFeedback,
  onAccessRequired,
  onViewing,
  onRetry,
  reconnectToken = 0,
  onInbox,
  onSpaces,
  tablet = false,
  headerHidden = false,
  keyboardInput = false,
  visible = true,
}: {
  link: TerminalLink;
  environment: EnvironmentConnection;
  /** 来自共享环境投影流的连接与四范围状态；未传时仅按单窗格观察流判定。 */
  environmentState?: MobileEnvironmentProjectionState | undefined;
  /** 当前页面是否在前台可见；为 false 时安全中止观察流省电，保持原生视图挂载并保留最后画面。 */
  active?: boolean | undefined;
  /** 已知的终端标题；没有时页面用地址兜底。 */
  title: string;
  /** 真实工作目录和电脑名；没有时副标题回落地址 · core。 */
  place?: TerminalPlace | undefined;
  /** 从 Inbox 打开时的核对提示。 */
  hint?: string | undefined;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  replyUnconfirmed: boolean;
  setReplyUnconfirmed: (unconfirmed: boolean) => void;
  clipboardFeedback: {
    isCurrentPaste: (paste: TerminalClipboardOperation) => boolean;
    rememberPaste: (paste: TerminalClipboardOperation) => void;
    pasteNotice: string;
    setPasteNotice: (message: string) => void;
  };
  /** 环境不再接受本设备：带拒绝原因；没有原因（只有 401）时按「凭据未被接受」处理。 */
  onAccessRequired: (reason?: AccessRefusal) => void;
  onViewing?: ((viewing: boolean) => void) | undefined;
  /** 用户点按「重连」；本组件保持挂载，不重置原生画面，只重新建立观察流。 */
  onRetry: () => void;
  /** 每次用户重连加一，触发观察流重连；不换 key，旧画面留在原生视图里。 */
  reconnectToken?: number | undefined;
  /** 手机页头「返回 Inbox」：首页盖回终端上方，终端保持挂载。 */
  onInbox?: (() => void) | undefined;
  /** 手机「更多」菜单里的「回到 Spaces」；iPad 侧栏一直可见，不传。 */
  onSpaces?: (() => void) | undefined;
  /** iPad 右栏：页头左对齐、没有返回键。 */
  tablet?: boolean;
  /** 手机横屏且键盘弹出时收起页头，给终端留高度。 */
  headerHidden?: boolean;
  /**
   * 接管后终端视图直接收键（iPad 双栏）：原生 expo-libghostty 把硬件键盘（含 ctrl / alt）和点按终端
   * 弹出的键盘编码成终端字节，经同一条接管通道发出。手机仍只用回复草稿。
   */
  keyboardInput?: boolean;
  visible?: boolean;
}) {
  const terminal = useRef<TerminalSurface>(null);
  const viewer = useRef<Viewer | undefined>(undefined);
  const attemptSeq = useRef(0);
  const clipboard = useRef<TerminalClipboardOperation | undefined>(undefined);
  const { pasteNotice, setPasteNotice, isCurrentPaste, rememberPaste } = clipboardFeedback;
  const draftSelection = useRef<DraftSelection | undefined>(undefined);
  const draftRevision = useRef(0);
  const [pasteSelection, setPasteSelection] = useState<DraftSelection>();
  useEffect(() => {
    if (!visible) clipboard.current?.cancel();
  }, [visible]);
  const metrics = useRef<GridMetrics | undefined>(undefined);
  const bounds = useRef<{ width: number; height: number }>(undefined);
  const waiting = useRef<((metrics: GridMetrics) => void) | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const [viewport, setViewport] = useState(initialViewport);
  const [observedGrid, setObservedGrid] = useState<GridMetrics>();
  const [status, setStatus] = useState<keyof typeof statusLabels>("connecting");
  const [autoReconnect, setAutoReconnect] = useState(0);
  const [control, setControl] = useState<{
    owner: ChannelControl["owner"];
    holder?: ControlHolder | undefined;
    writable: boolean;
  }>();
  /** 别的设备刚输入过：顶部提示 10 秒。 */
  const [otherInput, setOtherInput] = useState<{ holder?: ControlHolder | undefined }>();
  /** 本设备持有输入时被别的设备输入：底部提示条 10 秒，本机再发送后收起。 */
  const [lost, setLost] = useState<{ holder?: ControlHolder | undefined }>();
  const [operation, setOperation] = useState<Operation>();
  const [operationError, setOperationError] = useState("");
  /** 回复被 Companion 拒了（输入权在发送途中转走，SIGO-300）：草稿留着，标「未发送」并给重试。 */
  const [draftRejected, setDraftRejected] = useState(false);
  const [preferredGrid, setPreferredGrid] = useState<TerminalGrid>();
  const [scrollHistory, setScrollHistory] = useState(false);
  const [keysExpanded, setKeysExpanded] = useState(false);
  const [terminalModes, setTerminalModes] = useState<TerminalModes>(DEFAULT_TERMINAL_MODES);
  const modeTracker = useRef(createTerminalModeTracker());
  /** 最近一帧真实到达时间；断线时冻结成界面上的「最后画面」时间，不用示例值。 */
  const lastFrameAtRef = useRef<number>(undefined);
  const [lastFrameAt, setLastFrameAt] = useState<number>();
  /** 流正常结束但访问可能已被撤销：先做一次轻量接入探测，再决定是断线还是拒绝。 */
  const [connectionProbe, setConnectionProbe] = useState(false);
  /** 终端失效后允许用户重查一次；第二次仍失效就不再提供无效的重试按钮。 */
  const unavailableTries = useRef(0);
  const [retryExhausted, setRetryExhausted] = useState(false);
  const failed = status !== "connecting" && status !== "observing";
  const reconnecting = status === "connecting" && lastFrameAt !== undefined;
  const machineStatus = findMachineForCore(environmentState?.projection, link.reference.coreId);
  const connectionIssue = resolveTerminalConnectionIssue({
    transport: environmentState?.transport,
    localCore: environmentState?.projection?.localCore,
    machine: machineStatus,
    paneStatus: status,
  });
  const upstreamBlocked =
    connectionIssue !== undefined &&
    (connectionIssue.scope === "machine_target" || connectionIssue.scope === "local_core");
  const identityMismatch = Boolean(connectionIssue?.identityMismatch);
  const inputBlocked =
    status !== "observing" || connectionProbe || Boolean(connectionIssue?.blocking);
  const [screenText, setScreenText] = useState<string>();
  const accessRequired = useEffectEvent(onAccessRequired);
  const prevUpstreamBlocked = useRef(false);
  const lastEnvRecoveries = useRef(environmentState?.recoveries ?? 0);

  // 上游故障进入阻塞态时冻结最后一帧到达时间，供横幅显示真实 HH:MM。
  useEffect(() => {
    if (upstreamBlocked && lastFrameAtRef.current !== undefined) {
      setLastFrameAt(lastFrameAtRef.current);
    }
  }, [upstreamBlocked]);

  // 设备授权被撤销时立即交由拒绝页并终止观察，不允许继续操作或读取。
  useEffect(() => {
    if (environmentState?.phase !== "refused") return;
    const reason =
      environmentState.refusal === "approval_denied" ? "grant_rejected" : environmentState.refusal;
    accessRequired(reason);
  }, [environmentState?.phase, environmentState?.refusal]);

  // 上游故障（本机 core 失联、机器目标掉线或环境传输中断）恢复时，保持原生视图不重挂并自动重附着。
  useEffect(() => {
    const wasBlocked = prevUpstreamBlocked.current;
    prevUpstreamBlocked.current = upstreamBlocked;
    const nextRecoveries = environmentState?.recoveries ?? 0;
    const envRecovered = nextRecoveries !== lastEnvRecoveries.current;
    lastEnvRecoveries.current = nextRecoveries;

    if (!active || identityMismatch || status === "unavailable") return;
    if ((wasBlocked && !upstreamBlocked) || (envRecovered && status !== "observing")) {
      setAutoReconnect((current) => current + 1);
    }
  }, [active, environmentState?.recoveries, identityMismatch, status, upstreamBlocked]);

  // 断线 / 失效后仍保留最后一帧：已打开的文字面板不强制收起，菜单也还能读取（SIGO-202 A6）。
  const readingText = screenText !== undefined;
  const viewing = status === "observing" && !inputBlocked && !readingText;
  const reportViewing = useEffectEvent((value: boolean) => onViewing?.(value));
  useEffect(() => {
    reportViewing(viewing);
    return () => reportViewing(false);
  }, [viewing]);
  const canRead = status === "observing" || lastFrameAt !== undefined;
  const controlling = status === "observing" && !inputBlocked && control?.writable;
  const colors = useThemeColors();
  const subtitle = terminalPlaceSubtitle(place, link.reference.address, link.reference.coreId);

  function measureGrid() {
    const grid = measureGridForConnection(viewer.current);
    setPreferredGrid((current) => (grid && fitsGrid(current, grid) ? current : grid));
  }

  function measureGridForConnection(connection: Viewer | undefined) {
    const frame = bounds.current;
    const cells = metrics.current;
    if (!frame || !cells || frame.width < cells.cellWidth || frame.height < cells.cellHeight) {
      if (connection) delete connection.preferredGrid;
      return;
    }
    const grid = {
      cols: Math.floor(frame.width / cells.cellWidth),
      rows: Math.floor(frame.height / cells.cellHeight),
    };
    if (connection) connection.preferredGrid = grid;
    return grid;
  }

  function syncControl(connection: Viewer) {
    if (connection.control)
      setControl({
        owner: connection.control.owner,
        holder: connection.control.holder,
        writable: writable(connection),
      });
  }

  function receiveControl(connection: Viewer, event: ChannelControl) {
    // 拒绝已换掉或已中止的观察的迟到控制消息（SIGO-257）。
    if (viewer.current !== connection || connection.signal.aborted) return;
    const previous = connection.control;
    const hadInput =
      connection.inputHeld === true ||
      previous?.owner === "self" ||
      connection.heldEpoch !== undefined;
    const changed =
      event.owner === "other" &&
      previous !== undefined &&
      (previous.owner !== "other" ||
        previous.epoch !== event.epoch ||
        !sameHolder(previous.holder, event.holder));
    connection.control = event;
    clipboard.current?.controlChanged(event);
    if (event.owner === "self") connection.inputHeld = true;
    if (changed) {
      setOtherInput({ holder: event.holder });
      if (hadInput) {
        // 被别的设备输入：旧回执作废，草稿留在输入框里，再发送即切回本机。
        delete connection.resend;
        setLost({ holder: event.holder });
        setOperationError("");
      }
      connection.inputHeld = false;
    } else if (event.owner !== "other") {
      setOtherInput(undefined);
      setLost(undefined);
    }
    if (event.owner !== "self") {
      delete connection.heldEpoch;
      delete connection.targetGrid;
    }
    syncControl(connection);
    if (connection.firstFrameReceived && !inputBlocked) {
      continueReply(connection);
    }
  }

  /** 有等待发送的草稿就发出去；没输入权时先隐式接管。发送期间只留一份，最新草稿覆盖旧的。 */
  function continueReply(connection: Viewer) {
    const reply = connection.resend;
    if (
      reply === undefined ||
      connection.pending ||
      connection.signal.aborted ||
      !connection.firstFrameReceived ||
      inputBlocked
    )
      return;
    if (!writable(connection)) {
      void takeControl().then((taken) => {
        if (taken) {
          // 接管期间按下的键先发完，再发排队的草稿。
          continueKeys(connection);
          continueReply(connection);
        } else {
          abandonQueuedInput(connection);
        }
      });
      return;
    }
    delete connection.resend;
    setLost(undefined);
    setOtherInput(undefined);
    sendText(reply);
  }

  /**
   * 隐式接管失败的统一出口：没送到的按键和排队草稿一起丢掉，不留在下一次控制事件里补发
   * （SIGO-202 A2）。让用户核对画面后重新按。
   */
  function abandonQueuedInput(connection: Viewer) {
    delete connection.keys;
    delete connection.resend;
  }

  /** 发送草稿：只在正常观察且新首帧已就绪时手动触发；断线 / 重连 / 上游故障期间不发送，也不自动重放。 */
  function sendDraft() {
    const connection = viewer.current;
    if (
      inputBlocked ||
      !connection ||
      !connection.firstFrameReceived ||
      !draft ||
      connection.signal.aborted
    )
      return;
    setLost(undefined);
    setOtherInput(undefined);
    setDraftRejected(false);
    clipboard.current?.cancel();
    connection.resend = draft;
    connection.draftAt = meterClock();
    continueReply(connection);
  }

  /** 隐式接管：接管与 RESIZE 合成一条记录，等回执（按 takeId 对账）；回执前按下的键和草稿在本页排队。 */
  async function takeControl(showOperation = true): Promise<boolean> {
    const connection = viewer.current;
    if (
      !connection ||
      connection.signal.aborted ||
      !connection.firstFrameReceived ||
      inputBlocked ||
      writable(connection) ||
      connection.pending
    )
      return false;
    if (!connection.control || !connection.channel) {
      setOperationError("Terminal is not connected yet. Please try again shortly.");
      return false;
    }
    if (!preferredGrid) {
      setOperationError("Terminal view is not ready yet. Please try again shortly.");
      return false;
    }

    connection.pending = "take";
    if (showOperation) setOperation("take");
    setOperationError("");
    try {
      const control = await connection.channel.take(preferredGrid);
      if (viewer.current !== connection || connection.signal.aborted) return false;
      connection.control = control;
      connection.heldEpoch = control.epoch;
      connection.targetGrid = preferredGrid;
      connection.inputHeld = true;
      syncControl(connection);
      return true;
    } catch (error) {
      if (viewer.current !== connection || connection.signal.aborted) return false;
      setOperationError(
        error instanceof TakeRefused && error.result === "conflict"
          ? "Another device just took control. Please send again."
          : "Could not take control. Please try again.",
      );
      return false;
    } finally {
      delete connection.pending;
      if (viewer.current === connection && !connection.signal.aborted && showOperation)
        setOperation(undefined);
    }
  }

  async function runCommand(command: ChannelCommand, submittedDraft?: string, fromKeys = false) {
    const connection = viewer.current;
    const channel = connection?.channel;
    const epoch = connection?.heldEpoch;
    if (
      !connection ||
      !channel ||
      epoch === undefined ||
      !connection.firstFrameReceived ||
      inputBlocked ||
      !writable(connection) ||
      connection.pending
    )
      return;

    const startedAt = meterClock();
    connection.pending = command.kind === "data" ? "send" : "resize";
    if (!fromKeys) setOperation(connection.pending);
    if (submittedDraft !== undefined) {
      setOperationError("");
      setReplyUnconfirmed(true);
    }
    try {
      // 输入等 Companion 的回执（SIGO-300）：写进终端才算发出；代次过期等被拒时字节没写，走下面的 InputRejected。
      if (command.kind === "data") await channel.input(epoch, command.bytes);
      else await channel.resize(epoch, command);
      if (viewer.current !== connection || connection.signal.aborted) return;
      if (command.kind === "data")
        connection.meter?.sent(
          submittedDraft === undefined ? startedAt : (connection.draftAt ?? startedAt),
        );
      if (submittedDraft !== undefined) {
        setReplyUnconfirmed(false);
        setDraft((current) => (current === submittedDraft ? "" : current));
      }
      if (command.kind === "resize") connection.targetGrid = command;
    } catch (error) {
      if (viewer.current !== connection || connection.signal.aborted) return;
      delete connection.heldEpoch;
      syncControl(connection);
      // outcome_unknown（SIGO-260）：字节可能已写进终端，按下面「结果未知」处理，不当作没发出。
      if (error instanceof InputRejected && error.reason !== "outcome_unknown") {
        // 确定没写进终端：回复草稿留着（被清空了就放回去），标「未发送」给重试；按键丢掉队列让用户重按。
        if (submittedDraft !== undefined) {
          setReplyUnconfirmed(false);
          setDraft((current) => current || submittedDraft);
          setDraftRejected(true);
        } else if (fromKeys) {
          delete connection.keys;
          delete connection.resend;
          setOperationError(
            "Key input was not delivered: control moved to another device. Check the terminal before trying again.",
          );
        }
        return;
      }
      // Channel disconnected: bytes may or may not have arrived; keep draft unconfirmed and never auto-replay.
      if (fromKeys) {
        delete connection.keys;
        delete connection.resend;
        setOperationError(
          "Key input may not have been delivered. Check the terminal before trying again.",
        );
      } else {
        setOperationError(
          command.kind === "resize" ? "Could not confirm terminal size. Type again to retry." : "",
        );
      }
    } finally {
      delete connection.pending;
      if (viewer.current === connection && !connection.signal.aborted) {
        if (!fromKeys) setOperation(undefined);
        // 发送期间按下的键接着发；没有输入权时先接管。按键发完再发排队的草稿。
        continueKeys(connection);
        continueReply(connection);
      }
    }
  }

  const controlChanged = useEffectEvent(receiveControl);
  // 观察流只跟终端地址走：同一个终端重开时外壳可能传新的 link 对象，不能因此重连、
  // 清掉接管回执和进行中的发送（SIGO-202 A3）。
  const currentReference = useEffectEvent(() => link.reference);
  const currentVisible = useEffectEvent(() => visible);

  // 终端页被首页盖住或回到前台：告诉 Companion 这个挂载可不可见（不可见的挂载不接管，ADR-0016 修订）。
  useEffect(() => {
    viewer.current?.channel?.setVisible(visible);
  }, [visible]);

  const resizeToFit = useEffectEvent((grid: TerminalGrid) => {
    if (!fitsGrid(viewer.current?.targetGrid, grid)) void runCommand({ kind: "resize", ...grid });
  });

  useEffect(() => {
    if (!controlling || !preferredGrid || operation) return;
    const timer = setTimeout(() => resizeToFit(preferredGrid), 150);
    return () => clearTimeout(timer);
  }, [controlling, preferredGrid, operation]);

  useEffect(() => {
    if (otherInput && AppState.currentState === "active")
      AccessibilityInfo.announceForAccessibility(
        `${holderLabel(otherInput.holder)} just typed; layout now follows the other device's size`,
      );
  }, [otherInput]);

  useEffect(() => {
    if (!otherInput) return;
    const timer = setTimeout(() => setOtherInput(undefined), 10_000);
    return () => clearTimeout(timer);
  }, [otherInput]);

  useEffect(() => {
    if (!lost) return;
    const timer = setTimeout(() => setLost(undefined), 10_000);
    return () => clearTimeout(timer);
  }, [lost]);

  /** 原生终端视图收到的按键字节：排队按序发出；第一次按键即隐式接管，回执到了再送。 */
  function sendKeys(base64: string) {
    const connection = viewer.current;
    // 断线 / 重连 / 首帧未就绪 / 上游故障期间旧画面只用来核对，不接受输入，也不缓存到恢复后重放。
    if (inputBlocked || !connection || !connection.firstFrameReceived) return;
    const bytes = legacyControlKeys(Array.from(atob(base64), (char) => char.charCodeAt(0)));
    enqueueKeys(connection, bytes);
  }

  /** 可展开按键栏的字节：只在本机看着终端且首帧就绪时入队；断线、后台或失败态直接丢弃，不缓存重放。 */
  function sendPanelKeys(bytes: readonly number[]) {
    const connection = viewer.current;
    if (
      !connection ||
      !connection.firstFrameReceived ||
      inputBlocked ||
      AppState.currentState !== "active"
    )
      return;
    enqueueKeys(connection, bytes);
  }

  function enqueueKeys(connection: Viewer, bytes: readonly number[]) {
    if (
      !bytes.length ||
      connection.signal.aborted ||
      !connection.firstFrameReceived ||
      inputBlocked
    )
      return;
    clipboard.current?.cancel();
    const queued = [...(connection.keys ?? []), ...bytes];
    // 单次请求上限；持续按住也不会无限攒着。
    connection.keys = queued.slice(0, MAX_TERMINAL_INPUT_BYTES);
    setLost(undefined);
    setOtherInput(undefined);
    continueKeys(connection);
  }

  /** 有输入权就按序发；没有则先接管，接管成功后接着发。失败即丢弃队列，不自动重放。 */
  function continueKeys(connection: Viewer) {
    if (!connection.keys?.length || connection.pending) return;
    if (connection.signal.aborted || !connection.firstFrameReceived || inputBlocked) {
      delete connection.keys;
      return;
    }
    if (writable(connection)) {
      flushKeys(connection);
      return;
    }
    void takeControl(false).then((taken) => {
      if (taken) flushKeys(connection);
      else abandonQueuedInput(connection);
    });
  }

  function flushKeys(connection: Viewer) {
    const keys = connection.keys;
    if (!keys?.length || connection.pending || !writable(connection)) return;
    if (connection.signal.aborted) {
      delete connection.keys;
      return;
    }
    const batch = keys.slice(0, MAX_TERMINAL_INPUT_BYTES);
    connection.keys = keys.slice(batch.length);
    void runCommand({ kind: "data", bytes: Uint8Array.from(batch) }, undefined, true);
  }

  function sendText(text: string) {
    if (!text) return;
    const bytes = new TextEncoder().encode(text.replace(/\r?\n/g, "\r") + "\r");
    if (bytes.length > MAX_TERMINAL_INPUT_BYTES) {
      setOperationError("Reply is too long. Shorten it and try again.");
      return;
    }
    void runCommand({ kind: "data", bytes }, text);
  }

  useEffect(() => {
    if (!readingText) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setScreenText(undefined);
      return true;
    });
    return () => back.remove();
  }, [readingText]);

  useEffect(() => {
    if (!ready || !active || environmentState?.phase === "refused" || identityMismatch) {
      if (viewer.current) {
        delete viewer.current.keys;
        delete viewer.current.resend;
      }
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const attemptId = ++attemptSeq.current;
    const connection: Viewer = { attemptId, signal, firstFrameReceived: false };
    measureGridForConnection(connection);
    viewer.current = connection;
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        // 失焦 / 后台：停止发送，丢掉还没送出的按键，不缓存到回前台再重放。
        delete connection.keys;
        delete connection.resend;
        setKeysExpanded(false);
        controller.abort();
      }
    });

    async function resize(grid: TerminalGrid) {
      const current = metrics.current;
      if (!current) throw new Error("Terminal view is not ready yet.");
      if (fitsGrid(current, grid)) return;
      const size = viewportSize(grid, current);
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) throw new Error("Terminal connection closed.");
        const done = (error?: Error) => {
          clearTimeout(timeout);
          signal.removeEventListener("abort", abort);
          waiting.current = undefined;
          if (error) reject(error);
          else resolve();
        };
        const abort = () => done(new Error("Terminal connection closed."));
        const timeout = setTimeout(
          () => done(new Error("Device cannot display the current terminal size.")),
          5000,
        );
        signal.addEventListener("abort", abort, { once: true });
        waiting.current = (next) => {
          if (fitsGrid(next, grid)) done();
        };
        setViewport(size);
      });
    }

    async function connect() {
      modeTracker.current.reset();
      setTerminalModes(DEFAULT_TERMINAL_MODES);
      // 用户重连时旧画面留在原生视图里；状态切回 connecting，控制权和发送保持禁用。
      setStatus("connecting");
      setObservedGrid(undefined);
      setControl(undefined);
      setOperation(undefined);
      const meter = meterTerminal(TERMINAL_RECORDS_PATH);
      connection.meter = meter;
      signal.addEventListener("abort", () => meter.stop(), { once: true });
      try {
        const opened = currentVisible();
        const channel = await openTerminalChannel(environment, currentReference(), opened, signal);
        if (signal.aborted) return;
        connection.channel = channel;
        if (currentVisible() !== opened) channel.setVisible(!opened);
        let sized = false;
        for await (const event of channel.events) {
          if (signal.aborted) return;
          if (event.kind === "control") {
            controlChanged(connection, event);
          } else if (event.kind === "resize") {
            await resize(event);
            if (signal.aborted) return;
            setObservedGrid(metrics.current);
            sized = true;
          } else if (event.kind === "data") {
            if (!sized) throw new Error("Environment has not sent terminal size yet.");
            // 原生视图按 base64 收字节（跨桥只能传字符串）。
            const data = fromByteArray(event.data);
            if (modeTracker.current.consume(atob(data)))
              setTerminalModes(modeTracker.current.state);
            const surface = terminal.current;
            if (!surface) return;
            // 保持字节顺序，单次跨桥写入最多 48 KiB。
            for (let offset = 0; offset < data.length; offset += 65536) {
              if (signal.aborted || viewer.current !== connection) return;
              await surface.write(data.slice(offset, offset + 65536));
            }
            meter.output();
            if (signal.aborted || viewer.current !== connection) return;
            const isFirstFrame = !connection.firstFrameReceived;
            connection.firstFrameReceived = true;
            lastFrameAtRef.current = Date.now();
            if (isFirstFrame) setLastFrameAt(lastFrameAtRef.current);
            if (unavailableTries.current > 0) {
              unavailableTries.current = 0;
              setRetryExhausted(false);
            }
            setStatus("observing");
          }
        }
        if (signal.aborted || viewer.current !== connection) return;
        connection.cancelClipboard?.();
        delete connection.keys;
        delete connection.resend;
        setKeysExpanded(false);
        setControl(undefined);
        setOperation(undefined);
        setLastFrameAt(lastFrameAtRef.current);
        setStatus("disconnected");
        // 撤权时 Companion 只正常关流，看不到 401；带证明再接入一次，只有真正被拒才交给拒绝页。
        setConnectionProbe(true);
        try {
          await environment.join(AbortSignal.any([signal, AbortSignal.timeout(4_000)]));
        } catch (cause) {
          if (signal.aborted || viewer.current !== connection) return;
          if (cause instanceof EnvironmentError && cause.status === 401) {
            accessRequired();
            return;
          }
          if (cause instanceof AccessRefused) {
            accessRequired(cause.reason);
            return;
          }
          // 网络类失败仍是断线，保持 disconnected 状态。
        } finally {
          if (!signal.aborted && viewer.current === connection) setConnectionProbe(false);
        }
      } catch (cause) {
        if (signal.aborted || viewer.current !== connection) return;
        connection.cancelClipboard?.();
        delete connection.keys;
        delete connection.resend;
        setKeysExpanded(false);
        setControl(undefined);
        setOperation(undefined);
        setLastFrameAt(lastFrameAtRef.current);
        if (cause instanceof EnvironmentError && cause.status === 401) {
          accessRequired();
          return;
        }
        if (cause instanceof AccessRefused) {
          accessRequired(cause.reason);
          return;
        }
        // 404 是终端本身已不在；有旧画面的网络 / 中继故障按断线处理，只有首次就连不上才用「无法打开」。
        if (cause instanceof EnvironmentError && cause.status === 404) {
          unavailableTries.current += 1;
          setRetryExhausted(unavailableTries.current > 1);
        }
        setStatus(
          cause instanceof EnvironmentError && cause.status === 404
            ? "unavailable"
            : lastFrameAtRef.current !== undefined
              ? "disconnected"
              : "failed",
        );
      } finally {
        controller.abort();
      }
    }

    void connect();
    return () => {
      controller.abort();
      appState.remove();
      if (viewer.current === connection) viewer.current = undefined;
    };
  }, [
    active,
    autoReconnect,
    environment,
    environmentState?.phase,
    identityMismatch,
    link.href,
    ready,
    reconnectToken,
  ]);

  function startPaste() {
    const connection = viewer.current;
    if (
      !visible ||
      readingText ||
      status !== "observing" ||
      !connection?.control ||
      connection.signal.aborted ||
      AppState.currentState !== "active"
    )
      return;
    clipboard.current?.cancel();
    setPasteNotice("");
    const revision = draftRevision.current;
    const selection = draftSelection.current;
    const channel = connection.channel;
    /** 图片经数据通道的 image 记录粘贴：没有输入权时先隐式接管，记录带回执里的代次。 */
    const pasteImage: TerminalImagePaste = async (image, pasteSignal, onCommit) => {
      if (!writable(connection) && !(await takeControl(false)))
        throw new ImagePasteFailure(terminalImageNotice.changed);
      pasteSignal.throwIfAborted();
      const epoch = connection.heldEpoch;
      if (!channel || epoch === undefined || !writable(connection))
        throw new ImagePasteFailure(terminalImageNotice.changed);
      onCommit();
      try {
        const result = await channel.pasteImage(
          epoch,
          { ...image, bracketed: modeTracker.current.bracketedPaste },
          pasteSignal,
        );
        return terminalImagePasteResult(result);
      } catch (error) {
        if (!(error instanceof InputRejected)) throw error;
        // 分片被拒（输入权已转走）：与输入被拒同样放下代次，下次粘贴或发送先重新接管。
        delete connection.heldEpoch;
        syncControl(connection);
        return "unsent";
      }
    };
    const paste = startTerminalClipboard({
      lifetime: connection.signal,
      control: connection.control,
      paste: channel && pasteImage,
      ready: () =>
        connection.preferredGrid !== undefined &&
        connection.pending !== "take" &&
        connection.pending !== "send",
      ownsFeedback: () => isCurrentPaste(paste),
      report: setPasteNotice,
      onText(text) {
        // 系统提供器读取期间若草稿已编辑，保留用户后来写入的内容。
        if (draftRevision.current !== revision) return;
        const inserted = insertClipboardText(draft, selection, text);
        draftRevision.current += 1;
        draftSelection.current = inserted.selection;
        setDraft(inserted.value);
        setPasteSelection(inserted.selection);
      },
    });
    clipboard.current = paste;
    rememberPaste(paste);
    connection.cancelClipboard = () => paste.cancel();
    return paste;
  }

  async function readScreen() {
    clipboard.current?.cancel();
    try {
      const screen = await terminal.current?.viewportText();
      if (screen !== undefined) setScreenText(screen);
    } catch {
      setScreenText("Could not read screen text right now.");
    }
  }

  const sendDisabled = inputBlocked;
  // 可编辑输入栏只在正常观察、重连中有草稿时才出现；终端失效时不再摆一个能编辑的输入框
  // （SIGO-202 A7）。有草稿就把草稿留成只读，说明不会重放。
  const unavailable = status === "unavailable";
  const bannerVisible =
    !connectionProbe && (failed || reconnecting || Boolean(connectionIssue?.blocking));
  const composerVisible =
    (!unavailable &&
      (status === "observing" || reconnecting || Boolean(connectionIssue?.blocking))) ||
    draft !== "";
  const composerReadOnly = (unavailable || identityMismatch) && draft !== "";
  const draftNotice = !connectionProbe &&
    (failed || reconnecting || Boolean(connectionIssue?.blocking)) &&
    draft !== "" && (
      <View testID="terminal-draft-notice" className="gap-1 px-4 pb-1">
        <Tag tone="warning">Unsent</Tag>
        <Text className="text-label text-fg-muted">
          {status === "unavailable"
            ? "Draft kept here. This terminal is no longer available—return to Spaces to reopen it and check the screen. The draft will not be replayed automatically."
            : identityMismatch
              ? "Draft kept here. This remote machine's identity changed—return to Spaces to check the target before continuing. The draft will not be replayed automatically."
              : "Draft kept. After reconnecting, check the latest frame before sending. Keys that were not delivered are not replayed automatically."}
        </Text>
      </View>
    );
  // Reply rejected (SIGO-300): guaranteed not written to terminal; keep draft and allow Retry.
  const rejectedNotice = !draftNotice && draftRejected && draft !== "" && (
    <View testID="terminal-draft-rejected" className="gap-1 px-4 pb-1">
      <View className="flex-row items-center justify-between gap-2">
        <Tag tone="warning">Unsent</Tag>
        {status === "observing" && (
          <Button size="regular" variant="secondary" onPress={sendDraft}>
            Retry
          </Button>
        )}
      </View>
      <Text className="text-label text-fg-muted">
        Control moved to another device while sending, so the reply was not written to the terminal.
        Draft kept—check the screen and tap Retry.
      </Text>
    </View>
  );
  const keyBar =
    !tablet && status === "observing" && !sendDisabled && keysExpanded ? (
      <TerminalKeyBar
        disabled={control === undefined || (!controlling && preferredGrid === undefined)}
        modes={terminalModes}
        onKeys={sendPanelKeys}
      />
    ) : undefined;

  const toolsMenu = (
    <TerminalToolsMenu
      address={link.reference.address}
      coreId={link.reference.coreId}
      href={link.href}
      folder={place?.folder}
      computer={place?.computer}
      canRead={canRead}
      canToggleHistory={status === "observing"}
      historyOn={scrollHistory}
      onReadScreen={() => void readScreen()}
      onToggleHistory={() => setScrollHistory((current) => !current)}
      onSpaces={
        tablet
          ? undefined
          : onSpaces &&
            (() => {
              clipboard.current?.cancel();
              onSpaces();
            })
      }
    />
  );

  return (
    <View style={styles.observer}>
      <View
        style={styles.observer}
        accessibilityElementsHidden={readingText}
        importantForAccessibility={readingText ? "no-hide-descendants" : "auto"}
      >
        {headerHidden ? (
          // 横屏 + 键盘只收标题和返回，保留「更多」，读取屏幕文字 / 历史 / 复制仍可达。
          <View style={[styles.compactHeader, { backgroundColor: colors.surfaceTerminal }]}>
            {toolsMenu}
          </View>
        ) : (
          <TerminalDetailHeader
            layout={tablet ? "tablet" : "phone"}
            title={title}
            subtitle={subtitle}
            onBack={
              tablet
                ? undefined
                : onInbox &&
                  (() => {
                    clipboard.current?.cancel();
                    onInbox();
                  })
            }
            trailing={toolsMenu}
            notice={
              !failed && otherInput ? (
                <Tag tone="neutral">{`${holderLabel(otherInput.holder)} just typed`}</Tag>
              ) : undefined
            }
          />
        )}
        {hint !== undefined && (
          <View style={styles.hint}>
            <Text className="text-label text-fg-muted">{hint}</Text>
          </View>
        )}
        {status === "connecting" && lastFrameAt === undefined && !connectionProbe && (
          <View style={styles.statusRow}>
            <Spinner tone="neutral" accessibilityLabel="Opening terminal" />
            <Text style={{ color: colors.fgMuted }}>{statusLabels.connecting}</Text>
          </View>
        )}
        {connectionProbe && (
          <View style={styles.statusRow}>
            <Spinner tone="neutral" accessibilityLabel="Checking access" />
            <Text style={{ color: colors.fgMuted }}>Checking connection…</Text>
          </View>
        )}
        {bannerVisible && (
          <TerminalConnectionBanner
            issue={
              connectionIssue ?? {
                kind:
                  status === "failed"
                    ? "failed"
                    : status === "unavailable"
                      ? "unavailable"
                      : "disconnected",
              }
            }
            lastFrameAt={lastFrameAt}
            reconnecting={reconnecting && !upstreamBlocked}
            retryExhausted={retryExhausted}
            onRetry={onRetry}
            onSpaces={tablet ? undefined : onSpaces}
          />
        )}
        {pasteNotice && (
          <View style={styles.alertRow}>
            <Callout tone="warning" alert testID="terminal-paste-notice">
              {pasteNotice}
            </Callout>
          </View>
        )}
        {operationError && (
          <View style={styles.alertRow}>
            <Callout tone="destructive" alert testID="terminal-operation-error">
              {operationError}
            </Callout>
          </View>
        )}
        {replyUnconfirmed && (status !== "observing" || operation !== "send") && (
          <View style={styles.alertRow}>
            <Callout tone="warning" alert testID="terminal-reply-unconfirmed">
              Could not confirm whether the reply was delivered. Check the terminal first.
            </Callout>
          </View>
        )}
        {/* 固定 key：横幅、错误条等条件兄弟节点出现时，原生终端不能被 React 重新挂载，否则最后一帧会丢。 */}
        <View key="terminal-frame" style={styles.terminalFrame}>
          <View style={[styles.terminalPane, { backgroundColor: colors.surfaceTerminal }]}>
            <TerminalViewportScroll
              grid={status === "observing" && !controlling ? observedGrid : undefined}
              onLayout={({ nativeEvent }) => {
                bounds.current = nativeEvent.layout;
                measureGrid();
              }}
            >
              <ScrollView nestedScrollEnabled scrollEnabled={!scrollHistory}>
                <NativeTerminal
                  // 断线 / 重连时旧画面只用于核对，不接受输入；iPad 硬件键盘同样收起。
                  readOnly={!keyboardInput || sendDisabled}
                  onInput={({ nativeEvent }) => sendKeys(nativeEvent.data)}
                  // 终端配色随主题：terminal-* token，dark / light 切换时原生视图就地换色。
                  theme={{
                    background: colors.surfaceTerminal,
                    foreground: colors.fgTerminal,
                    cursorColor: colors.fgTerminal,
                  }}
                  style={viewport}
                  ref={terminal}
                  onResize={({ nativeEvent }) => {
                    if (
                      !(
                        nativeEvent.cellWidth > 0 &&
                        nativeEvent.cellHeight > 0 &&
                        nativeEvent.pixel > 0
                      )
                    )
                      return;
                    metrics.current = nativeEvent;
                    waiting.current?.(nativeEvent);
                    measureGrid();
                    setReady(true);
                  }}
                  onTextSelection={({ nativeEvent }) => setScreenText(nativeEvent.text)}
                />
              </ScrollView>
            </TerminalViewportScroll>
            {lastFrameAt !== undefined && sendDisabled && (
              // 原生终端是 Metal surface，别对容器加 opacity（会不绘制）；用同色半透明遮罩调暗。
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, styles.frameScrim]}
                className="bg-surface-terminal"
              />
            )}
          </View>
          {failed && lastFrameAt === undefined && (
            <View
              style={[
                StyleSheet.absoluteFill,
                styles.emptyFrame,
                { backgroundColor: colors.surfaceTerminal },
              ]}
            >
              <StatePanel
                fill
                testID="terminal-no-frame"
                title="No terminal frame yet"
                message={
                  status === "unavailable"
                    ? "This terminal link is no longer available and there is no previous frame to show. Return to Spaces to reopen it."
                    : "Initial connection failed and there is no previous frame to show. Check the computer and network, then reconnect."
                }
              />
            </View>
          )}
        </View>
        {lost && <TerminalOtherInput holder={lost.holder} />}
        {composerVisible && (draftNotice || rejectedNotice)}
        {composerVisible && (
          <View style={sendDisabled ? styles.dimmedComposer : undefined}>
            <ChatComposer
              testID="terminal-composer"
              value={draft}
              onChangeText={(text) => {
                draftRevision.current += 1;
                setPasteSelection(undefined);
                setDraft(text);
              }}
              selection={pasteSelection}
              onSelectionChange={({ nativeEvent }) => {
                draftSelection.current = nativeEvent.selection;
                setPasteSelection(undefined);
              }}
              readOnly={composerReadOnly}
              placeholder={
                unavailable
                  ? "Terminal unavailable; draft will not be sent"
                  : sendDisabled
                    ? "Available once reconnected"
                    : "Reply"
              }
              onSend={sendDraft}
              onStop={() => undefined}
              busy={false}
              ready={
                !sendDisabled &&
                operation === undefined &&
                (controlling || (preferredGrid !== undefined && control !== undefined))
              }
              sending={!sendDisabled && (operation === "send" || operation === "take")}
              sendingLabel={operation === "take" ? "Taking control" : "Sending"}
              sendLabel={
                unavailable
                  ? "Send, terminal unavailable"
                  : sendDisabled
                    ? "Send, unavailable until connection is restored"
                    : "Send"
              }
              stopLabel="Stop"
              autoCapitalize="none"
              autoCorrect={false}
              fadeColor={colors.surfaceTerminal}
              keysExpanded={keysExpanded}
              {...(!sendDisabled &&
                visible &&
                !readingText && {
                  leadingAction: <TerminalSystemPaste onStart={startPaste} />,
                })}
              {...(keyBar !== undefined && { header: keyBar })}
              {...(!tablet &&
                !sendDisabled && {
                  onToggleKeys: () => setKeysExpanded((current) => !current),
                })}
            />
          </View>
        )}
      </View>
      {readingText && (
        <View
          style={[
            StyleSheet.absoluteFill,
            styles.textPanel,
            { backgroundColor: colors.surfaceCanvas },
          ]}
          accessibilityViewIsModal
        >
          <Button size="regular" variant="secondary" onPress={() => setScreenText(undefined)}>
            Back to terminal
          </Button>
          <Divider />
          <ScrollView contentContainerStyle={styles.textContent}>
            <Text selectable style={{ color: colors.fg }}>
              {screenText || "No text on screen."}
            </Text>
          </ScrollView>
        </View>
      )}
    </View>
  );
}
