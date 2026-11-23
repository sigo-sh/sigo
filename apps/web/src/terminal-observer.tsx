import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  TerminalControlEvent,
  TerminalGrid,
  TerminalReference,
} from "@herdbeat/terminals/contract";
import type { Terminal } from "ghostty-web";
import { HTTPError } from "ky";
import { takeTerminalControl, terminalEvents } from "./environment-api.js";
import { TerminalReply } from "./terminal-reply.js";
import {
  canWrite,
  dataCommand,
  enqueueCommand,
  type CommandResult,
  type ViewerCommands,
} from "./viewer-commands.js";

async function loadGhostty() {
  const [{ Ghostty, Terminal }, { default: wasmUrl }] = await Promise.all([
    import("ghostty-web"),
    import("ghostty-web/ghostty-vt.wasm?url"),
  ]);
  return { Terminal, ghostty: await Ghostty.load(wasmUrl) };
}

let ghostty: ReturnType<typeof loadGhostty> | undefined;

function terminalEmulator() {
  ghostty ??= loadGhostty().catch((error: unknown) => {
    ghostty = undefined;
    throw error;
  });
  return ghostty;
}

type ViewStatus = "connecting" | "viewing" | "unavailable" | "closed" | "error";
interface ViewerConnection extends ViewerCommands {
  terminal?: Terminal;
  targetGrid?: TerminalGrid;
  painting?: boolean;
}

function preferredGrid(
  viewport: HTMLElement,
  terminal: Terminal,
): TerminalGrid {
  const metrics = terminal.renderer?.getMetrics();
  if (!metrics?.width || !metrics.height)
    return { cols: terminal.cols, rows: terminal.rows };
  return {
    cols: Math.max(2, Math.floor((viewport.clientWidth - 16) / metrics.width)),
    rows: Math.max(
      2,
      Math.floor(Math.min(window.innerHeight * 0.7, 760) / metrics.height),
    ),
  };
}

export function TerminalObserver({
  reference,
  title,
  onConnectionEnd,
  draft,
  setDraft,
}: {
  reference: TerminalReference;
  title: string;
  onConnectionEnd: () => void;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const connection = useRef<ViewerConnection>(null);
  const [status, setStatus] = useState<ViewStatus>("connecting");
  const [attempt, setAttempt] = useState(0);
  const [owner, setOwner] = useState<TerminalControlEvent["owner"]>("none");
  const [writable, setWritable] = useState(false);
  const [taking, setTaking] = useState(false);
  const [operationError, setOperationError] = useState("");

  function syncControl(viewer: ViewerConnection) {
    const writable = canWrite(viewer);
    if (viewer.terminal) {
      viewer.terminal.options.disableStdin = !writable;
      if (viewer.terminal.element)
        viewer.terminal.element.contentEditable = String(writable);
    }
    setOwner(viewer.control?.owner ?? "none");
    setWritable(writable);
  }

  function resizeViewer(viewer: ViewerConnection, element: HTMLElement) {
    if (!viewer.terminal || !canWrite(viewer)) return;
    const grid = preferredGrid(element, viewer.terminal);
    if (
      grid.cols === viewer.targetGrid?.cols &&
      grid.rows === viewer.targetGrid.rows
    )
      return;
    viewer.targetGrid = grid;
    void enqueueCommand(viewer, { kind: "resize", ...grid }).then((result) => {
      if (result !== "accepted" && viewer.targetGrid === grid)
        delete viewer.targetGrid;
      if (result === "unknown" && connection.current === viewer) {
        syncControl(viewer);
        setOperationError(
          "Could not confirm the terminal size. Take control to try again.",
        );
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
      const receipt = await takeTerminalControl(
        viewer.control,
        grid,
        viewer.signal,
      );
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
      setOperationError(
        "Input delivery is unknown. Check the terminal before sending again.",
      );
    } else if (result === "unsent" && !viewer.signal.aborted) {
      setOperationError((current) => current || "Input was not sent.");
    }
  }

  const updateControl = useEffectEvent(syncControl);
  const updateSize = useEffectEvent(resizeViewer);
  const sendRawInput = useEffectEvent(
    (viewer: ViewerConnection, value: string) => {
      if (!canWrite(viewer) || viewer.painting) return;
      const command = dataCommand(value);
      if (command) {
        void enqueueCommand(viewer, command).then((result) =>
          reportInput(viewer, result),
        );
      } else {
        setOperationError("Input is too long. Send it in smaller parts.");
      }
    },
  );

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
    function scheduleResize() {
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
      for await (const event of terminalEvents(reference, signal)) {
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
            const opened = new emulator.Terminal({
              ghostty: emulator.ghostty,
              cols: event.cols,
              rows: event.rows,
              disableStdin: true,
              fontSize: 14,
              theme: { background: "#101317", foreground: "#eaedf0" },
            });
            const focused = document.activeElement;
            opened.open(element);
            viewer.terminal = opened;
            opened.onData((value) => sendRawInput(viewer, value));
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
          viewer.painting = true;
          try {
            terminal.write(
              Uint8Array.from(atob(event.data), (byte) => byte.charCodeAt(0)),
            );
          } finally {
            viewer.painting = false;
          }
          if (!painted) {
            painted = true;
            setStatus("viewing");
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
  }, [reference, attempt, onConnectionEnd]);

  function retry() {
    setStatus("connecting");
    setAttempt((value) => value + 1);
  }

  return (
    <section aria-labelledby="terminal-heading">
      <a href="/">All terminals</a>
      <h1 id="terminal-heading">{title}</h1>
      <p className="core">
        <code>{reference.address}</code> · Core <code>{reference.coreId}</code>
      </p>
      <p role="status">
        {status === "connecting"
          ? "Opening read-only view…"
          : writable
            ? "You have control"
            : owner === "other"
              ? "Another browser has control"
              : "Read only"}
      </p>
      {status === "unavailable" && (
        <p role="alert">This terminal link is unavailable.</p>
      )}
      {status === "closed" && <p role="alert">The terminal stream ended.</p>}
      {status === "error" && (
        <p role="alert">
          Could not open this terminal. Check the environment and try again.
        </p>
      )}
      {(status === "closed" || status === "error") && (
        <button type="button" className="secondary" onClick={retry}>
          Reconnect viewer
        </button>
      )}
      {status === "viewing" && (
        <div className="terminal-control">
          <button
            type="button"
            onClick={() => void takeControl()}
            disabled={writable || taking}
          >
            {taking ? "Taking control…" : "Take control"}
          </button>
          <p>
            Control applies to browsers connected through this Companion. Direct
            CLI clients can still send input and resize the terminal.
          </p>
          {writable && (
            <p id="terminal-keyboard-help">
              Press Enter from the output to focus terminal input. Press
              Shift+Escape to return to the output.
            </p>
          )}
        </div>
      )}
      {operationError && <p role="alert">{operationError}</p>}
      <div
        ref={viewport}
        className="terminal-viewport"
        role="region"
        aria-label="Terminal output"
        aria-describedby={writable ? "terminal-keyboard-help" : undefined}
        tabIndex={0}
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
          if (
            writable &&
            event.target === event.currentTarget &&
            event.key === "Enter"
          ) {
            event.preventDefault();
            connection.current?.terminal?.focus();
          }
        }}
        onWheelCapture={(event) => {
          const element = event.currentTarget;
          if (
            element.scrollHeight > element.clientHeight ||
            element.scrollWidth > element.clientWidth
          )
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
