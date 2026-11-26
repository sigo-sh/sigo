import type {
  TerminalControlEvent,
  TerminalGrid,
  TerminalReference,
} from "@sigo/terminals/contract";
import { terminalHref } from "@sigo/terminals/contract";
import type { Terminal } from "ghostty-web";
import { HTTPError } from "ky";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import {
  readAppearance,
  resolvedTheme,
  TERMINAL_FONT_SIZE,
  useAppearance,
  useResolvedTheme,
} from "./appearance.ts";
import { useDesktopFocus } from "./desktop-focus.ts";
import { desktopWorkbench } from "./desktop-workbench.ts";
import { takeTerminalControl, terminalEvents } from "./environment-api.ts";
import { environmentHref, remoteEnvironment } from "./relay-route.ts";
import {
  currentTerminalPalette,
  ghosttyTheme,
  terminalFontFamily,
  terminalLook,
} from "./terminal-appearance.ts";
import { TerminalReply } from "./terminal-reply.tsx";
import {
  Alert,
  AlertDescription,
  Button,
  Kbd,
  Label,
  NativeSelect,
  NativeSelectOption,
  Separator,
} from "./ui/index.ts";
import {
  canWrite,
  dataCommand,
  enqueueCommand,
  type CommandResult,
  type ViewerCommands,
} from "./viewer-commands.ts";
import {
  readViewportPreference,
  removeViewportPreference,
  saveViewportPreference,
} from "./viewport-preferences.ts";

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

const PANE_FONT_SIZES = Array.from(
  { length: TERMINAL_FONT_SIZE.max - TERMINAL_FONT_SIZE.min + 1 },
  (_, index) => TERMINAL_FONT_SIZE.min + index,
);

/** 窗格字号下拉里「跟随外观」的值：不存窗格字号，用外观偏好。 */
const FOLLOW_APPEARANCE = "";

/** 就地换字号和字体；Ghostty 重量字宽，画布随之变大或变小。 */
function setTerminalFont(terminal: Terminal, fontSize: number, fontFamily: string) {
  if (terminal.options.fontSize !== fontSize) terminal.options.fontSize = fontSize;
  if (terminal.options.fontFamily !== fontFamily) terminal.options.fontFamily = fontFamily;
}

function clampFontSize(size: number) {
  return Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, size));
}

let ghostty: ReturnType<typeof loadGhostty> | undefined;

function terminalEmulator() {
  ghostty ??= loadGhostty().catch((error: unknown) => {
    ghostty = undefined;
    throw error;
  });
  return ghostty;
}

export const terminalControlScope = desktopWorkbench
  ? "Control applies within this Sigo desktop window. Other direct clients and Companion connections can still send input and resize the terminal."
  : "Control applies to devices connected through this Companion. Direct CLI clients can still send input and resize the terminal.";

type ViewStatus = "connecting" | "viewing" | "unavailable" | "closed" | "error";
interface ViewerConnection extends ViewerCommands {
  terminal?: Terminal;
  /** 终端创建时的调色板；配色变了且没在操作时重连，按新配色重画。 */
  look?: ReturnType<typeof terminalLook>;
  targetGrid?: TerminalGrid;
  painting?: boolean;
}

function preferredGrid(viewport: HTMLElement, terminal: Terminal): TerminalGrid {
  const metrics = terminal.renderer?.getMetrics();
  if (!metrics?.width || !metrics.height) return { cols: terminal.cols, rows: terminal.rows };
  const maxHeight = Number.parseFloat(getComputedStyle(viewport).maxHeight);
  return {
    cols: Math.max(2, Math.floor((viewport.clientWidth - 16) / metrics.width)),
    rows: Math.max(
      2,
      Math.floor((maxHeight || Math.min(window.innerHeight * 0.7, 760)) / metrics.height),
    ),
  };
}

export function TerminalObserver({
  reference,
  title,
  onConnectionEnd,
  draft,
  setDraft,
  viewportKey,
}: {
  reference: TerminalReference;
  title: string;
  onConnectionEnd: () => void;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  viewportKey?: string;
}) {
  const { environmentId, coreId, address } = reference;
  const headingId = useId();
  const keyboardHelpId = useId();
  const fontKey = viewportKey && `${viewportKey}:font`;
  const scrollKey = viewportKey && `${viewportKey}:scroll`;
  const historyKey = viewportKey && `${viewportKey}:history`;
  // 窗格自己的字号（布局里每格可单独调）；没调过或选了「跟随外观」时用外观偏好里的终端字号。
  // 旧版存下的值（含默认存下的 14、被夹到 20 的更大值）当作显式选择，可在下拉里切回跟随。
  const [paneFontSize, setPaneFontSize] = useState(() => {
    const stored = readViewportPreference(fontKey, -1);
    return stored < 0 ? undefined : clampFontSize(stored);
  });
  const appearance = useAppearance();
  const fontSize = paneFontSize ?? appearance.terminalFontSize;
  const fontFamily = terminalFontFamily(appearance.terminalFont);
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const connection = useRef<ViewerConnection>(null);
  const [status, setStatus] = useState<ViewStatus>("connecting");
  const [attempt, setAttempt] = useState(0);
  const [owner, setOwner] = useState<TerminalControlEvent["owner"]>("none");
  const [writable, setWritable] = useState(false);
  const [taking, setTaking] = useState(false);
  const [operationError, setOperationError] = useState("");
  // 接力：单个终端页打开即聚焦，布局里的窗格获得焦点时聚焦。
  const focusHandlers = useDesktopFocus(reference, !viewportKey);

  function syncControl(viewer: ViewerConnection) {
    const writable = canWrite(viewer);
    if (viewer.terminal) {
      viewer.terminal.options.disableStdin = !writable;
      if (viewer.terminal.element) viewer.terminal.element.contentEditable = String(writable);
    }
    setOwner(viewer.control?.owner ?? "none");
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
        setOperationError("Could not confirm the terminal size. Take control to try again.");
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
      const receipt = await takeTerminalControl(viewer.control, grid, viewer.signal);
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
        setOperationError("Could not take control. Try again.");
      }
    } finally {
      if (connection.current === viewer) setTaking(false);
    }
  }

  function reportInput(viewer: ViewerConnection, result: CommandResult) {
    if (result === "unknown") {
      if (connection.current === viewer) syncControl(viewer);
      setOperationError("Input delivery is unknown. Check the terminal before sending again.");
    } else if (result === "unsent" && !viewer.signal.aborted) {
      setOperationError((current) => current || "Input was not sent.");
    }
  }

  const updateControl = useEffectEvent(syncControl);
  const updateSize = useEffectEvent(resizeViewer);
  const currentFontSize = useEffectEvent(() => fontSize);
  const sendRawInput = useEffectEvent((viewer: ViewerConnection, value: string) => {
    if (!canWrite(viewer) || viewer.painting) return;
    const command = dataCommand(value);
    if (command) {
      void enqueueCommand(viewer, command).then((result) => reportInput(viewer, result));
    } else {
      setOperationError("Input is too long. Send it in smaller parts.");
    }
  });

  async function sendDraft(value: string): Promise<CommandResult> {
    const viewer = connection.current;
    const command = dataCommand(value);
    if (!viewer || !command) return "unsent";
    setOperationError("");
    const result = await enqueueCommand(viewer, command);
    reportInput(viewer, result);
    return result;
  }

  useEffect(() => {
    const element = host.current;
    const container = viewport.current;
    if (!element || !container) return;
    const controller = new AbortController();
    const { signal } = controller;
    const viewer: ViewerConnection = {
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
      for await (const event of terminalEvents({ environmentId, coreId, address }, signal)) {
        if (signal.aborted) break;
        const terminal = viewer.terminal;
        if (event.kind === "control") {
          viewer.control = event;
          updateControl(viewer);
          scheduleResize();
        } else if (event.kind === "resize") {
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
            if (focused instanceof HTMLElement && focused !== document.body)
              focused.focus({ preventScroll: true });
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
      clearTimeout(resizeTimer);
      resizeObserver.disconnect();
      window.removeEventListener("resize", scheduleResize);
      connection.current = null;
      viewer.terminal?.dispose();
      element.replaceChildren();
    };
  }, [environmentId, coreId, address, attempt, onConnectionEnd, scrollKey, historyKey]);

  function retry() {
    setStatus("connecting");
    setAttempt((value) => value + 1);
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

  /** `undefined`：跟随外观，删掉窗格自己的存储。 */
  function changeFontSize(size: number | undefined) {
    setPaneFontSize(size);
    if (size === undefined) removeViewportPreference(fontKey);
    else saveViewportPreference(fontKey, size);
  }

  return (
    <section aria-labelledby={headingId} {...focusHandlers}>
      {viewportKey ? (
        <h3 id={headingId}>
          <a href={environmentHref(terminalHref(reference))}>{title}</a>
        </h3>
      ) : (
        <>
          <a href={environmentHref("/")}>All terminals</a>
          <h1 id={headingId}>{title}</h1>
          {!desktopWorkbench && !remoteEnvironment && (
            <a
              href={`sigo://observe?link=${encodeURIComponent(new URL(terminalHref(reference), window.location.origin).href)}`}
            >
              Open in Sigo mobile
            </a>
          )}
          <div className="core flex items-center gap-2">
            <code>{address}</code>
            <Separator orientation="vertical" className="h-3!" />
            <span>
              Core <code>{coreId}</code>
            </span>
          </div>
        </>
      )}
      <p role="status">
        {status === "connecting"
          ? "Opening read-only view…"
          : writable
            ? "You have control"
            : owner === "other"
              ? desktopWorkbench
                ? "Another pane has control"
                : "Another device has control"
              : "Read only"}
      </p>
      {status === "unavailable" && (
        <Alert variant="destructive">
          <AlertDescription>This terminal link is unavailable.</AlertDescription>
        </Alert>
      )}
      {status === "closed" && (
        <Alert variant="destructive">
          <AlertDescription>The terminal stream ended.</AlertDescription>
        </Alert>
      )}
      {status === "error" && (
        <Alert variant="destructive">
          <AlertDescription>
            Could not open this terminal. Check the environment and try again.
          </AlertDescription>
        </Alert>
      )}
      {(status === "closed" || status === "error") && (
        <Button type="button" variant="secondary" onClick={retry}>
          Reconnect viewer
        </Button>
      )}
      {status === "viewing" && (
        <div className="terminal-control">
          <Button
            type="button"
            variant="primary"
            onClick={() => void takeControl()}
            disabled={writable || taking}
            loading={taking}
          >
            {taking ? "Taking control…" : "Take control"}
          </Button>
          {!viewportKey && <p>{terminalControlScope}</p>}
          {writable && (
            <p id={keyboardHelpId}>
              Press <Kbd>Enter</Kbd> from the output to focus terminal input. Press <Kbd>Shift</Kbd>
              +<Kbd>Escape</Kbd> to return to the output.
            </p>
          )}
        </div>
      )}
      {operationError && (
        <Alert
          variant="destructive"
          dismissLabel="Dismiss terminal error"
          onDismiss={() => setOperationError("")}
        >
          <AlertDescription>{operationError}</AlertDescription>
        </Alert>
      )}
      {fontKey && status === "viewing" && (
        <div className="pane-font">
          <Label htmlFor={`${headingId}-font-size`}>Font size</Label>
          <NativeSelect
            id={`${headingId}-font-size`}
            size="sm"
            value={paneFontSize ?? FOLLOW_APPEARANCE}
            onChange={(event) =>
              changeFontSize(
                event.target.value === FOLLOW_APPEARANCE ? undefined : Number(event.target.value),
              )
            }
          >
            <NativeSelectOption value={FOLLOW_APPEARANCE}>
              Match appearance ({appearance.terminalFontSize} px)
            </NativeSelectOption>
            {PANE_FONT_SIZES.map((size) => (
              <NativeSelectOption key={size} value={size}>
                {size} px
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      )}
      <div
        ref={viewport}
        className="terminal-viewport"
        role="region"
        aria-label="Terminal output"
        aria-describedby={writable ? keyboardHelpId : undefined}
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
      <TerminalReply
        connected={status === "viewing"}
        draft={draft}
        setDraft={setDraft}
        writable={writable}
        onSend={sendDraft}
      />
    </section>
  );
}
