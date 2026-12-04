import { ArrowUp, ChevronRight, Clock, FileText, SquareTerminal } from "lucide-react";
import { useState } from "react";
import type * as React from "react";

import { cn } from "./lib/utils.ts";
import { RequestCard, type RequestCardProps } from "./request-card.tsx";

// Presentation shape for the chat view: describes only what the UI renders; callers map it from conversation logs (ADR-0012 data layer) or fixtures.

/** Body text span: strings are plain text; `{ code }` is inline code (monospace, subtle background, `accent` text). */
type ChatSpan = string | { code: string };

/** Tool call row: command (monospace), file read, or thinking (renders only "Thinking · N s", decision 0030). */
interface ChatTool {
  id: string;
  kind: "command" | "file" | "thinking";
  label: string;
  /** One-line result summary; absent for thinking. */
  summary?: string;
  /** Completed: draws a `status-done` dot at the end. */
  done?: boolean;
  /** Raw text shown when expanded; when absent, expanding only flips the chevron. */
  detail?: string;
}

type ChatEntry =
  /** Separator at conversation switches (`/clear`, resume), e.g., "New chat · 10:12". */
  | { kind: "separator"; id: string; label: string; time: string }
  | { kind: "user"; id: string; text: string }
  | { kind: "agent"; id: string; spans: readonly ChatSpan[] }
  | { kind: "tools"; id: string; tools: readonly ChatTool[] }
  /** List of completed items reported by the agent (ticket id + title). */
  | {
      kind: "checklist";
      id: string;
      title: string;
      items: readonly { id: string; label: string }[];
    };

/** Data for the Request card; callbacks are supplied by ChatThread's `onKey` / `onTerminal`. */
type ChatRequest = Omit<RequestCardProps, "onKey" | "onTerminal">;

interface ChatThreadProps {
  entries: readonly ChatEntry[];
  /** Request card when the terminal is blocked, pinned above the composer; `requestMode` is determined by whether `options` are present. */
  request?: ChatRequest | undefined;
  /** Send text from the composer (trimmed, non-empty). Sending takes control and writes to the same terminal (decisions 0012, 0032). */
  onSend: (text: string) => void;
  /** Key or option pressed on the Request card. */
  onKey: (key: string) => void;
  /** Request card "Handle in terminal" action: switches back to the terminal view. */
  onTerminal: () => void;
  /** When embedded inside PaneCard, omit its own `surface-card` background to follow the card. */
  bare?: boolean;
  className?: string;
}

/**
 * Desktop chat view (ChatThread design board, decisions 0028-0033): messages stick to the bottom, tool calls collapse to one line,
 * and a Request card is pinned above the composer while the terminal waits for your reply. Presentational only: does not read conversation logs or write to the terminal directly; everything goes through callbacks.
 */
function ChatThread({
  entries,
  request,
  onSend,
  onKey,
  onTerminal,
  bare = false,
  className,
}: ChatThreadProps) {
  return (
    <div
      data-slot="chat-thread"
      className={cn(
        "flex h-full min-h-0 flex-col font-sans text-fg",
        !bare && "bg-surface-card",
        className,
      )}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-auto px-5 pt-4 pb-3.5">
        {/* mt-auto pins messages to the bottom while still allowing scrolling to the top when content overflows. */}
        <div className="mt-auto flex flex-col gap-3.5 text-body leading-5">
          {entries.map((entry) => (
            <ChatEntryView key={entry.id} entry={entry} />
          ))}
        </div>
      </div>
      {request && (
        <RequestCard {...request} onKey={onKey} onTerminal={onTerminal} className="mx-3" />
      )}
      <ChatComposer onSend={onSend} />
    </div>
  );
}

function ChatEntryView({ entry }: { entry: ChatEntry }) {
  switch (entry.kind) {
    case "separator":
      return (
        <div
          role="separator"
          aria-label={entry.label}
          className="flex items-center gap-2.5 text-caption text-fg-subtle"
        >
          <span className="h-px flex-1 bg-line-hair" />
          <span>
            {entry.label} · {entry.time}
          </span>
          <span className="h-px flex-1 bg-line-hair" />
        </div>
      );
    case "user":
      return (
        <div className="max-w-[78%] self-end rounded-bubble bg-fill-segment px-3 py-2">
          {entry.text}
        </div>
      );
    case "agent":
      return (
        <p className="m-0">
          {entry.spans.map((span, index) =>
            typeof span === "string" ? (
              span
            ) : (
              <code
                // Spans lack stable ids: an entire message is appended chunk by chunk (decision 0033) with no middle insertions, so order is identity.
                // oxlint-disable-next-line react/no-array-index-key -- spans are appended in order, so index is identity
                key={index}
                className="rounded-inner bg-fill-segment px-1.25 py-px font-mono text-label text-accent"
              >
                {span.code}
              </code>
            ),
          )}
        </p>
      );
    case "tools":
      return (
        <div className="flex flex-col gap-0.5">
          {entry.tools.map((tool) => (
            <ChatToolRow key={tool.id} tool={tool} />
          ))}
        </div>
      );
    case "checklist":
      return (
        <div className="flex flex-col gap-1.5">
          <p className="m-0">{entry.title}</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-label">
            {entry.items.map((item) => (
              <li key={item.id} className="flex items-center gap-2">
                <span aria-hidden="true" className="size-1.5 rounded-capsule bg-status-done" />
                <span className="w-16 font-mono text-fg-muted">{item.id}</span>
                <span className="text-fg-muted">{item.label}</span>
              </li>
            ))}
          </ul>
        </div>
      );
  }
}

const TOOL_ICONS = { command: SquareTerminal, file: FileText, thinking: Clock } as const;

function ChatToolRow({ tool }: { tool: ChatTool }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = TOOL_ICONS[tool.kind];
  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex h-7 w-full items-center gap-2 rounded-row px-2 text-left text-label text-fg-muted hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn("size-2.5 flex-none text-fg-subtle", expanded && "rotate-90")}
        />
        <Icon aria-hidden="true" className="size-3.25 flex-none" />
        <span className={cn("flex-none text-fg", tool.kind === "command" && "font-mono")}>
          {tool.label}
        </span>
        <span className="min-w-0 flex-1 truncate text-fg-subtle">{tool.summary}</span>
        {tool.done && (
          <>
            <span
              aria-hidden="true"
              className="size-1.5 flex-none rounded-capsule bg-status-done"
            />
            <span className="sr-only">, done</span>
          </>
        )}
      </button>
      {expanded && tool.detail && (
        <pre className="m-0 ml-7 overflow-auto font-mono text-label whitespace-pre-wrap text-fg-muted">
          {tool.detail}
        </pre>
      )}
    </>
  );
}

/** Composer (decision 0032): Enter sends, Shift+Enter inserts a newline; Enter during IME composition only commits candidates without sending. */
function ChatComposer({ onSend }: { onSend: (text: string) => void }) {
  const [draft, setDraft] = useState("");
  function send() {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft("");
  }
  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }
  return (
    <div className="mx-3 mt-2.5 mb-3 flex flex-col gap-1.5 rounded-card bg-fill-segment py-2 pr-2 pl-3 ring-1 ring-line-hair">
      <label className="flex">
        <span className="sr-only">Message claude</span>
        <textarea
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Message claude; sending takes control"
          className="min-h-10 flex-1 resize-none border-0 bg-transparent text-body leading-5 text-fg outline-none placeholder:text-fg-subtle"
        />
      </label>
      <div className="flex items-center gap-2">
        {/* Board uses fg-subtle; on fill-segment dark contrast is only 4.3, so use fg-muted. */}
        <span className="flex-1 text-caption text-fg-muted">
          ⏎ Send · ⇧⏎ New line · Input goes to the same terminal
        </span>
        <button
          type="button"
          aria-label="Send"
          onClick={send}
          className="grid size-7 place-items-center rounded-capsule bg-accent text-fg-on-accent focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
        >
          <ArrowUp aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

export { ChatThread };
export type { ChatEntry, ChatRequest, ChatSpan, ChatThreadProps, ChatTool };
