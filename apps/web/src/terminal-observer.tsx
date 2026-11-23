import { useEffect, useRef, useState } from "react";
import type { TerminalReference } from "@herdbeat/terminals/contract";
import type { Terminal } from "ghostty-web";
import { HTTPError } from "ky";
import { terminalEvents } from "./environment-api.js";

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

export function TerminalObserver({
  reference,
  title,
  onConnectionEnd,
}: {
  reference: TerminalReference;
  title: string;
  onConnectionEnd: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<ViewStatus>("connecting");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const controller = new AbortController();
    const { signal } = controller;
    let terminal: Terminal | undefined;

    async function observe(element: HTMLDivElement) {
      const emulator = await terminalEmulator();
      if (signal.aborted) return;
      let painted = false;
      for await (const event of terminalEvents(reference, signal)) {
        if (signal.aborted) break;
        if (event.kind === "resize") {
          if (terminal) {
            terminal.resize(event.cols, event.rows);
          } else {
            terminal = new emulator.Terminal({
              ghostty: emulator.ghostty,
              cols: event.cols,
              rows: event.rows,
              disableStdin: true,
              fontSize: 14,
              theme: { background: "#101317", foreground: "#eaedf0" },
            });
            const focused = document.activeElement;
            terminal.open(element);
            // Ghostty 会准备输入控件，查看模式保留选区和复制所需的焦点能力。
            element.contentEditable = "false";
            element.tabIndex = -1;
            element.setAttribute("role", "presentation");
            element.removeAttribute("aria-label");
            element.removeAttribute("aria-multiline");
            const selectionInput = element.querySelector("textarea");
            if (selectionInput) {
              selectionInput.readOnly = true;
              selectionInput.tabIndex = -1;
              selectionInput.setAttribute(
                "aria-label",
                "Read-only terminal selection",
              );
              selectionInput.blur();
            }
            if (focused instanceof HTMLElement && focused !== document.body)
              focused.focus({ preventScroll: true });
          }
        } else {
          if (!terminal) throw new Error("Missing initial terminal size.");
          terminal.write(
            Uint8Array.from(atob(event.data), (byte) => byte.charCodeAt(0)),
          );
          if (!painted) {
            painted = true;
            setStatus("viewing");
          }
        }
      }
      if (!signal.aborted) {
        setStatus("closed");
        onConnectionEnd();
      }
    }

    void observe(element).catch((error: unknown) => {
      if (signal.aborted) return;
      if (error instanceof HTTPError && error.response.status === 404) {
        setStatus("unavailable");
      } else {
        setStatus("error");
        onConnectionEnd();
      }
    });
    return () => {
      controller.abort();
      terminal?.dispose();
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
        {status === "connecting" ? "Opening read-only view…" : "Read only"}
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
      <div
        className="terminal-viewport"
        role="region"
        aria-label="Terminal output"
        tabIndex={0}
        onWheelCapture={(event) => {
          const viewport = event.currentTarget;
          if (
            viewport.scrollHeight > viewport.clientHeight ||
            viewport.scrollWidth > viewport.clientWidth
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
    </section>
  );
}
