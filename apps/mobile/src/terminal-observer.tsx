import {
  MAX_TERMINAL_INPUT_BYTES,
  type ControlHolder,
  type ControlReceipt,
  type TerminalCommand,
  type TerminalControlEvent,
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

import {
  EnvironmentError,
  observeTerminal,
  sendTerminalCommand,
  takeTerminalControl,
} from "./environment-api.ts";
import type { EnvironmentConnection } from "./environment/connection.ts";
import { AccessRefused, type AccessRefusal } from "./environment/join.ts";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { confirmTakeover } from "./settings/takeover-confirm.ts";
import { TerminalConnectionBanner } from "./terminal-connection-banner.tsx";
import { legacyControlKeys } from "./terminal-keys.ts";
import type { TerminalLink } from "./terminal-link.ts";
import { holderLabel, TerminalLostControl } from "./terminal-lost-control.tsx";
import { viewportSize } from "./terminal-viewport.ts";
import {
  Button,
  Callout,
  Card,
  Divider,
  Input,
  Inset,
  Row,
  Spinner,
  Tag,
  useCopy,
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

/** `confirm`：「接管前确认」弹窗还开着，期间按忙处理，不叠第二个确认。 */
type Operation = "confirm" | "take" | "resize" | "send";

interface Viewer {
  signal: AbortSignal;
  control?: TerminalControlEvent;
  receipt?: ControlReceipt;
  targetGrid?: TerminalGrid;
  pending?: Operation;
  /** 「接回来并发送」：接管生效后要发送一次的草稿。 */
  resend?: string;
  /** 硬件键盘直接打进终端、还没发出去的字节（按序合并，一次只发一个请求）。 */
  keys?: number[];
}

function writable(viewer: Viewer) {
  return (
    !viewer.signal.aborted &&
    viewer.control?.owner === "self" &&
    viewer.control.generation === viewer.receipt?.generation
  );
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
  connecting: "正在打开只读终端…",
  observing: "只读",
  disconnected: "连接已断开。",
  unavailable: "终端链接已失效。",
  failed: "无法打开终端，请检查连接后重试。",
};

function fitsGrid(current: TerminalGrid | undefined, grid: TerminalGrid) {
  return current?.cols === grid.cols && current.rows === grid.rows;
}

export function TerminalObserver({
  link,
  environment,
  draft,
  setDraft,
  replyUnconfirmed,
  setReplyUnconfirmed,
  onAccessRequired,
  onRetry,
  keyboardInput = false,
}: {
  link: TerminalLink;
  environment: EnvironmentConnection;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  replyUnconfirmed: boolean;
  setReplyUnconfirmed: (unconfirmed: boolean) => void;
  /** 环境不再接受本设备：带拒绝原因；没有原因（只有 401）时按「凭据未被接受」处理。 */
  onAccessRequired: (reason?: AccessRefusal) => void;
  onRetry: () => void;
  /**
   * 接管后终端视图直接收键（iPad 双栏）：原生 expo-libghostty 把硬件键盘（含 ctrl / alt）和点按终端
   * 弹出的键盘编码成终端字节，经同一条接管通道发出。手机仍只用回复草稿。
   */
  keyboardInput?: boolean;
}) {
  const terminal = useRef<TerminalSurface>(null);
  const viewer = useRef<Viewer | undefined>(undefined);
  const metrics = useRef<GridMetrics | undefined>(undefined);
  const bounds = useRef<{ width: number; height: number }>(undefined);
  const waiting = useRef<((metrics: GridMetrics) => void) | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const [viewport, setViewport] = useState(initialViewport);
  const [status, setStatus] = useState<keyof typeof statusLabels>("connecting");
  const [control, setControl] = useState<{
    owner: TerminalControlEvent["owner"];
    holder?: ControlHolder | undefined;
    writable: boolean;
  }>();
  /** 本设备操作时被另一方接走：记下接手者，直到用户选「继续只读」或接回来。 */
  const [lost, setLost] = useState<{ holder?: ControlHolder | undefined }>();
  const [operation, setOperation] = useState<Operation>();
  const [operationError, setOperationError] = useState("");
  const [preferredGrid, setPreferredGrid] = useState<TerminalGrid>();
  const [scrollHistory, setScrollHistory] = useState(false);
  const failed = status !== "connecting" && status !== "observing";
  const [screenText, setScreenText] = useState<string>();
  const accessRequired = useEffectEvent(onAccessRequired);
  const readingText = !failed && screenText !== undefined;
  const controlling = status === "observing" && control?.writable;
  const colors = useThemeColors();
  const { copy, isCopied } = useCopy();
  const controlLabel =
    control?.owner === "self"
      ? controlling
        ? "此设备正在操作"
        : "此设备持有操作权，输入尚未开放"
      : control?.owner === "other"
        ? `${holderLabel(control.holder)}正在操作`
        : statusLabels.observing;
  const statusTone = control?.owner === "other" ? "warning" : controlling ? "success" : "accent";

  function measureGrid() {
    const frame = bounds.current;
    const cells = metrics.current;
    if (!frame || !cells || frame.width < cells.cellWidth || frame.height < cells.cellHeight) {
      setPreferredGrid(undefined);
      return;
    }
    const grid = {
      cols: Math.floor(frame.width / cells.cellWidth),
      rows: Math.floor(frame.height / cells.cellHeight),
    };
    setPreferredGrid((current) => (fitsGrid(current, grid) ? current : grid));
  }

  function syncControl(connection: Viewer) {
    if (connection.control)
      setControl({
        owner: connection.control.owner,
        holder: connection.control.holder,
        writable: writable(connection),
      });
  }

  function receiveControl(connection: Viewer, event: TerminalControlEvent) {
    connection.control = event;
    // 对方接管时先发一条无人操作的中间事件，再发 other：以「手里还有回执」判断是本设备被接走。
    if (event.owner === "other" && connection.receipt) {
      // 被接走：旧回执作废，待发的草稿留在输入框里由用户决定。
      delete connection.receipt;
      delete connection.resend;
      setLost({ holder: event.holder });
    }
    syncControl(connection);
    continueReply(connection);
  }

  /** 接管生效后把「接回来并发送」的草稿发出去，只发一次。 */
  function continueReply(connection: Viewer) {
    const reply = connection.resend;
    if (reply === undefined || connection.pending || !writable(connection)) return;
    delete connection.resend;
    setLost(undefined);
    sendText(reply);
  }

  function stayReadOnly() {
    const connection = viewer.current;
    if (connection) {
      delete connection.resend;
      delete connection.receipt;
      syncControl(connection);
    }
    setLost(undefined);
  }

  /**
   * 只读时发送即接管（设计决策「输入即接管」）：开了「接管前确认」先问一次，取消就什么都不发；
   * 确认后接管，接管生效再发这份草稿。
   */
  async function takeOverAndSend() {
    const connection = viewer.current;
    if (!connection || connection.pending || connection.signal.aborted) return;
    connection.pending = "confirm";
    setOperation("confirm");
    const confirmed = await confirmTakeover();
    delete connection.pending;
    if (connection.signal.aborted) return;
    setOperation(undefined);
    if (confirmed) await takeBackAndSend();
  }

  async function takeBackAndSend() {
    const connection = viewer.current;
    if (!connection || !draft || connection.pending || connection.signal.aborted) return;
    connection.resend = draft;
    if (!(await takeControl())) {
      delete connection.resend;
      return;
    }
    continueReply(connection);
  }

  async function takeControl(): Promise<boolean> {
    const connection = viewer.current;
    if (
      !connection?.control ||
      connection.signal.aborted ||
      writable(connection) ||
      connection.pending ||
      !preferredGrid
    )
      return false;

    connection.pending = "take";
    setOperation("take");
    setOperationError("");
    try {
      const receipt = await takeTerminalControl(
        environment,
        connection.control,
        preferredGrid,
        connection.signal,
      );
      if (connection.signal.aborted) return false;
      connection.receipt = receipt;
      connection.targetGrid = preferredGrid;
      syncControl(connection);
      return true;
    } catch (error) {
      if (connection.signal.aborted) return false;
      setOperationError(
        error instanceof EnvironmentError && error.status === 409
          ? "接管未成功，请查看当前操作者后重试。"
          : "无法确认接管结果，请重试。",
      );
      return false;
    } finally {
      delete connection.pending;
      if (!connection.signal.aborted) setOperation(undefined);
    }
  }

  async function runCommand(command: TerminalCommand, submittedDraft?: string) {
    const connection = viewer.current;
    if (!connection?.control || !connection.receipt || !writable(connection) || connection.pending)
      return;

    const receipt = connection.receipt;
    connection.pending = command.kind === "data" ? "send" : "resize";
    setOperation(connection.pending);
    if (submittedDraft !== undefined) {
      setOperationError("");
      setReplyUnconfirmed(true);
    }
    try {
      await sendTerminalCommand(
        environment,
        { ...connection.control, ...receipt },
        command,
        connection.signal,
      );
      if (connection.signal.aborted) return;
      if (submittedDraft !== undefined) {
        setReplyUnconfirmed(false);
        setDraft((current) => (current === submittedDraft ? "" : current));
      }
      if (command.kind === "resize") connection.targetGrid = command;
    } catch (error) {
      if (connection.signal.aborted) return;
      delete connection.receipt;
      syncControl(connection);
      const rejected = error instanceof EnvironmentError && [401, 409].includes(error.status);
      if (submittedDraft !== undefined && rejected) setReplyUnconfirmed(false);
      setOperationError(
        command.kind === "resize"
          ? "无法确认终端尺寸，请重新接管。"
          : rejected
            ? "回复未发送，请重新接管。"
            : "",
      );
    } finally {
      delete connection.pending;
      if (!connection.signal.aborted) {
        setOperation(undefined);
        // 发送期间按下的键接着发。
        flushKeys(connection);
      }
    }
  }

  const controlChanged = useEffectEvent(receiveControl);

  const resizeToFit = useEffectEvent((grid: TerminalGrid) => {
    if (!fitsGrid(viewer.current?.targetGrid, grid)) void runCommand({ kind: "resize", ...grid });
  });

  useEffect(() => {
    if (!controlling || !preferredGrid || operation) return;
    const timer = setTimeout(() => resizeToFit(preferredGrid), 150);
    return () => clearTimeout(timer);
  }, [controlling, preferredGrid, operation]);

  useEffect(() => {
    if (status === "observing" && AppState.currentState === "active")
      AccessibilityInfo.announceForAccessibility(controlLabel);
  }, [status, controlLabel]);

  /** 原生终端视图收到的按键字节：排队按序发出，前一个请求结束再发下一批，不丢键也不乱序。 */
  function sendKeys(base64: string) {
    const connection = viewer.current;
    if (!connection || !writable(connection)) return;
    const bytes = legacyControlKeys(Array.from(atob(base64), (char) => char.charCodeAt(0)));
    connection.keys = [...(connection.keys ?? []), ...bytes];
    flushKeys(connection);
  }

  function flushKeys(connection: Viewer) {
    const keys = connection.keys;
    if (!keys?.length || connection.pending) return;
    if (!writable(connection)) {
      delete connection.keys;
      return;
    }
    const batch = keys.slice(0, MAX_TERMINAL_INPUT_BYTES);
    connection.keys = keys.slice(batch.length);
    void runCommand({ kind: "data", data: btoa(String.fromCharCode(...batch)) });
  }

  function sendText(text: string) {
    if (!text) return;
    const bytes = new TextEncoder().encode(text.replace(/\r?\n/g, "\r") + "\r");
    if (bytes.length > MAX_TERMINAL_INPUT_BYTES) {
      setOperationError("回复过长，请缩短后重试。");
      return;
    }
    void runCommand(
      {
        kind: "data",
        data: btoa(String.fromCharCode(...bytes)),
      },
      text,
    );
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
    if (!ready) return;
    const controller = new AbortController();
    const { signal } = controller;
    const connection: Viewer = { signal };
    viewer.current = connection;
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") controller.abort();
    });

    async function resize(grid: TerminalGrid) {
      const current = metrics.current;
      if (!current) throw new Error("终端视图尚未就绪。");
      if (fitsGrid(current, grid)) return;
      const size = viewportSize(grid, current);
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) throw new Error("终端连接已关闭。");
        const done = (error?: Error) => {
          clearTimeout(timeout);
          signal.removeEventListener("abort", abort);
          waiting.current = undefined;
          if (error) reject(error);
          else resolve();
        };
        const abort = () => done(new Error("终端连接已关闭。"));
        const timeout = setTimeout(() => done(new Error("设备无法显示当前终端尺寸。")), 5000);
        signal.addEventListener("abort", abort, { once: true });
        waiting.current = (next) => {
          if (fitsGrid(next, grid)) done();
        };
        setViewport(size);
      });
    }

    async function connect() {
      try {
        let sized = false;
        for await (const event of observeTerminal(environment, link.reference, signal)) {
          if (signal.aborted) return;
          if (event.kind === "control") {
            controlChanged(connection, event);
          } else if (event.kind === "resize") {
            await resize(event);
            sized = true;
          } else if (event.kind === "data") {
            if (!sized) throw new Error("环境尚未发送终端尺寸。");
            const surface = terminal.current;
            if (!surface) return;
            // 保持字节顺序，单次跨桥写入最多 48 KiB。
            for (let offset = 0; offset < event.data.length; offset += 65536) {
              if (signal.aborted) return;
              await surface.write(event.data.slice(offset, offset + 65536));
            }
            setStatus("observing");
          }
        }
        if (signal.aborted) return;
        setStatus("disconnected");
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof EnvironmentError && cause.status === 401) {
          accessRequired();
          return;
        }
        if (cause instanceof AccessRefused) {
          accessRequired(cause.reason);
          return;
        }
        setStatus(
          cause instanceof EnvironmentError && cause.status === 404 ? "unavailable" : "failed",
        );
      } finally {
        controller.abort();
      }
    }

    void connect();
    return () => {
      controller.abort();
      appState.remove();
      viewer.current = undefined;
    };
  }, [environment, link, ready]);

  async function readScreen() {
    try {
      const screen = await terminal.current?.viewportText();
      if (screen !== undefined) setScreenText(screen);
    } catch {
      setScreenText("暂时无法读取屏幕文字。");
    }
  }

  return (
    <View style={styles.observer}>
      <View
        style={styles.observer}
        accessibilityElementsHidden={readingText}
        importantForAccessibility={readingText ? "no-hide-descendants" : "auto"}
      >
        <Inset className="gap-0.5 pb-1">
          <Row
            size="xs"
            label="终端"
            mono={false}
            value={link.reference.address}
            trailing={
              <Button
                size="small"
                variant="ghost"
                leftIcon={isCopied(link.href) ? "checkmark" : "copy-outline"}
                accessibilityLabel={isCopied(link.href) ? "终端链接已复制" : "复制终端链接"}
                onPress={() => copy(link.href)}
              >
                {isCopied(link.href) ? "已复制" : "复制链接"}
              </Button>
            }
          />
          <Row size="xs" label="core" mono={false} value={link.reference.coreId} divider />
        </Inset>
        <Inset className="flex-row flex-wrap items-center gap-[6px]">
          {status === "connecting" ? (
            <View style={styles.statusRow}>
              <Spinner tone="neutral" accessibilityLabel="正在打开只读终端" />
              <Text style={{ color: colors.mutedForeground }}>{statusLabels.connecting}</Text>
            </View>
          ) : (
            !failed && <Tag tone={statusTone}>{controlLabel}</Tag>
          )}
          <Button
            size="small"
            variant="secondary"
            disabled={status !== "observing"}
            onPress={() => void readScreen()}
          >
            读取屏幕文字
          </Button>
          {status === "observing" && (
            <>
              <Button
                size="small"
                variant="secondary"
                onPress={() => setScrollHistory((current) => !current)}
              >
                {scrollHistory ? "平移当前画面" : "滚动终端历史"}
              </Button>
              <Button
                size="small"
                loading={operation === "take"}
                disabled={controlling || !!operation || !control || !preferredGrid}
                onPress={() => void takeControl()}
              >
                {operation === "take" ? "正在接管…" : "接管终端"}
              </Button>
              <Text style={[styles.scope, { color: colors.mutedForeground }]}>
                接管仅限同一 Companion，直连 core 仍可操作。
              </Text>
            </>
          )}
        </Inset>
        {failed && <TerminalConnectionBanner title={statusLabels[status]} onRetry={onRetry} />}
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
              无法确认回复是否送达，请先核对终端画面。
            </Callout>
          </View>
        )}
        {!failed && (
          <ScrollView
            style={{ backgroundColor: colors.terminalBackground }}
            horizontal
            nestedScrollEnabled
            onLayout={({ nativeEvent }) => {
              bounds.current = nativeEvent.layout;
              measureGrid();
            }}
          >
            <ScrollView nestedScrollEnabled scrollEnabled={!scrollHistory}>
              <NativeTerminal
                readOnly={!(keyboardInput && controlling)}
                onInput={({ nativeEvent }) => sendKeys(nativeEvent.data)}
                // 终端配色随主题：terminal-* token，dark / light 切换时原生视图就地换色。
                theme={{
                  background: colors.terminalBackground,
                  foreground: colors.terminalForeground,
                  cursorColor: colors.terminalForeground,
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
          </ScrollView>
        )}
        {lost && !controlling && (
          <TerminalLostControl
            holder={lost.holder}
            draft={draft}
            setDraft={setDraft}
            busy={operation === "take" || operation === "send"}
            onStayReadOnly={stayReadOnly}
            onTakeBackAndSend={() => void takeBackAndSend()}
          />
        )}
        {(controlling || (status === "observing" && control && !lost)) && (
          <>
            <Divider />
            <Card pad="sm" className="flex-row items-center gap-2">
              <Input
                style={[
                  styles.draft,
                  {
                    color: colors.foreground,
                    backgroundColor: colors.fill2,
                    borderColor: colors.inputWellEdge,
                  },
                ]}
                accessibilityLabel="回复草稿"
                placeholder={controlling ? "回复草稿" : "回复草稿，发送即接管"}
                multiline
                submitBehavior="newline"
                disableFullscreenUI
                autoCapitalize="none"
                autoCorrect={false}
                editable={operation !== "send" && operation !== "take"}
                value={draft}
                onChangeText={setDraft}
              />
              <Button
                size="regular"
                loading={operation === "send"}
                disabled={!!operation || !draft || (!controlling && !preferredGrid)}
                onPress={() => {
                  if (controlling) sendText(draft);
                  else void takeOverAndSend();
                }}
                testID="terminal-send"
              >
                {operation === "send"
                  ? "正在发送…"
                  : operation === "take"
                    ? "正在接管…"
                    : "发送回复"}
              </Button>
            </Card>
          </>
        )}
      </View>
      {readingText && (
        <View
          style={[
            StyleSheet.absoluteFill,
            styles.textPanel,
            { backgroundColor: colors.background },
          ]}
          accessibilityViewIsModal
        >
          <Button size="regular" variant="secondary" onPress={() => setScreenText(undefined)}>
            返回终端
          </Button>
          <Divider />
          <ScrollView contentContainerStyle={styles.textContent}>
            <Text selectable style={{ color: colors.foreground }}>
              {screenText || "屏幕没有文字。"}
            </Text>
          </ScrollView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  observer: { flex: 1 },
  alertRow: { paddingHorizontal: 16, paddingVertical: 4 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  scope: { paddingBottom: 4 },
  draft: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 44,
    maxHeight: 96,
    padding: 8,
  },
  textPanel: { paddingTop: 8 },
  textContent: { padding: 16 },
});
