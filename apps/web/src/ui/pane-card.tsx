import { CircleX } from "lucide-react";
import type * as React from "react";

import { cn } from "./lib/utils.ts";
import { StatusDot, type Status } from "./status-badge.tsx";

/** Card status: the four Inbox groups plus exited process. */
type PaneCardStatus = Status | "exited";

/** Card body: terminal canvas or chat view (decision 0028; switching replaces body only). */
type PaneCardView = "terminal" | "chat";

interface PaneCardProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** Status icon; `attention` adds a `status-attention-ring`, `exited` swaps to a red cross and `fg-muted` title. */
  status: PaneCardStatus;
  /** Focused card: `surface-card`; unfocused: `surface-card-dim`. Both use `elevation-rest` (no lift on focus) and keep full content opacity. */
  focused: boolean;
  title: string;
  /** Agent running in this pane, as its display label (`claude`, `codex`, ...). Omitted or null: plain terminal, shown with the shell mark. */
  agent?: string | null | undefined;
  /** Subtitle `agent · worktree · branch`, `<Device> just typed`, or computer name when offline. Omitted when empty. */
  meta?: React.ReactNode;
  /** Computer offline: hollow circle icon, `fg-muted` title, appends ", computer offline" to `aria-label`. Body dimming is handled by outer `data-core="lost"` styles. */
  offline?: boolean;
  /** Header right: short status hints such as control state; stays on the same line as title without wrapping. */
  actions?: React.ReactNode;
  /** Full-width notice bar below header (`TakeoverBanner`). */
  notice?: React.ReactNode;
  /** Footer bar, one of: needs-you reply bar, exited bar, or offline bar. In chat view, request card replaces the reply bar so caller omits it. */
  footer?: React.ReactNode;
  /** Header far-right pane menu; also contains the `Terminal | Chat` view toggle. */
  menu?: React.ReactNode;
  /** Active body view; defaults to terminal. */
  view?: PaneCardView | undefined;
  /** Whether chat history is available; when false, body stays on terminal. */
  chatAvailable?: boolean;
  /** Switches between Terminal and Chat views; when provided alongside `chatAvailable`, renders the capsule switch in the header (decision 0055). */
  onView?: ((view: PaneCardView) => void) | undefined;
  /** Chat view body, typically `<ChatThread bare />`; replaces terminal body when `view="chat"` and `chatAvailable`. */
  chat?: React.ReactNode;
}

/**
 * Workbench pane card (PaneCard board, decisions 0021-0027): 10px radius, 1px ring (from shadow token without affecting layout),
 * focus distinguished by surface only (same `elevation-rest` shadow) without reducing unfocused content opacity; amber outline when needs-you.
 * Single-line 32px header (aligned with Herdr App): agent mark, title, subtitle, status icon, flex spacer, `actions`, menu.
 * Narrow cards truncate subtitle before title without wrapping, so the terminal body always receives full height.
 * Exposes `--pane-card-surface` to the body as the default terminal background so the entire card brightens together on focus (decision 0023).
 */
function PaneCard({
  status,
  focused,
  title,
  agent,
  meta,
  offline = false,
  actions,
  notice,
  footer,
  menu,
  view,
  chatAvailable = false,
  onView,
  chat,
  className,
  children,
  ...props
}: PaneCardProps) {
  const showChat = view === "chat" && chatAvailable && chat !== undefined;
  const showViewSwitch = chatAvailable && onView !== undefined;
  const exited = status === "exited";
  const muted = exited || offline;
  const label = `${title} terminal${exited ? ", process exited" : ""}${offline ? ", computer offline" : ""}`;
  return (
    // Spread incoming props first so our data-slot is not overwritten when used as a context-menu trigger (asChild).
    <section
      {...props}
      aria-label={label}
      data-slot="pane-card"
      data-focused={focused}
      data-status={status}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col overflow-hidden text-body text-fg",
        "rounded-panel",
        "shadow-rest",
        focused ? "z-1 bg-surface-card" : "bg-surface-card-dim",
        status === "attention" && "ring-[1.5px] ring-status-attention-ring",
        className,
      )}
    >
      <header
        data-slot="pane-card-head"
        className="flex h-8 flex-none items-center gap-2 overflow-hidden border-b border-line-hair pr-2 pl-3.5"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <AgentMark agent={agent} />
          <button
            type="button"
            aria-pressed={focused}
            className="flex min-w-0 cursor-default items-baseline gap-2 border-0 bg-transparent p-0 text-left focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
          >
            <span
              data-slot="pane-title"
              className={cn(
                "max-w-full flex-none truncate font-semibold",
                muted ? "text-fg-muted" : "text-fg",
              )}
            >
              {title}
            </span>
            {meta && (
              // Subtitle yields first: narrow cards truncate subtitle before title.
              <span data-slot="pane-subtitle" className="min-w-0 truncate text-fg-subtle">
                {meta}
              </span>
            )}
          </button>
          <PaneStatusIcon status={status} offline={offline} />
        </span>
        {(showViewSwitch || actions || menu) && (
          <div className="flex min-w-0 flex-none items-center gap-1.5">
            {showViewSwitch && (
              <div
                role="tablist"
                aria-label="View"
                data-slot="pane-view-switch"
                className="flex flex-none rounded-capsule bg-fill-regular p-0.5"
              >
                {(
                  [
                    ["terminal", "Terminal"],
                    ["chat", "Chat"],
                  ] as const
                ).map(([kind, text]) => {
                  const selected = kind === "chat" ? showChat : !showChat;
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => onView(kind)}
                      className={cn(
                        "h-5.5 cursor-pointer rounded-capsule border-0 px-2.5 text-caption leading-5.5 transition-colors focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none",
                        selected
                          ? "bg-fill-segment-on font-semibold text-fg"
                          : "bg-transparent text-fg-muted hover:text-fg",
                      )}
                    >
                      {text}
                    </button>
                  );
                })}
              </div>
            )}
            {actions}
            {menu}
          </div>
        )}
      </header>
      {notice}
      {/* Unmount terminal body instead of display:none when switching to chat: a hidden canvas measures 0x0 and shrinks the PTY size. */}
      {!showChat && (
        <div data-slot="pane-card-content" className="min-h-0 flex-1 p-3">
          {children}
        </div>
      )}
      {showChat && (
        <div
          data-slot="pane-card-chat"
          className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]"
        >
          {chat}
        </div>
      )}
      {footer}
    </section>
  );
}

/** Placeholder monograms until brand marks are supplied; same tile as the sidebar agent rows (DeskShell board). */
const AGENT_MARKS: ReadonlyMap<string, { glyph: string; name: string }> = new Map([
  ["claude", { glyph: "C", name: "Claude Code" }],
  ["codex", { glyph: "X", name: "Codex" }],
  ["agy", { glyph: "A", name: "Antigravity" }],
]);

/** Leading agent mark: which agent runs in the pane; plain terminals show the shell mark. */
function AgentMark({ agent }: { agent: string | null | undefined }) {
  const name = agent?.trim();
  const mark = name
    ? (AGENT_MARKS.get(name) ?? { glyph: name.charAt(0).toUpperCase(), name })
    : { glyph: ">", name: "Shell" };
  return (
    <span
      data-slot="pane-agent"
      role="img"
      aria-label={mark.name}
      title={mark.name}
      className="grid size-4 flex-none place-items-center rounded-row bg-fill-regular font-mono text-[10px] leading-none font-semibold text-fg-muted"
    >
      {mark.glyph}
    </span>
  );
}

function PaneStatusIcon({ status, offline }: { status: PaneCardStatus; offline: boolean }) {
  if (status === "exited")
    return (
      <CircleX
        data-slot="pane-exited"
        aria-hidden="true"
        className="size-3 flex-none fill-danger text-surface-ground"
      />
    );
  if (offline)
    return (
      <span
        data-slot="pane-lost"
        aria-hidden="true"
        className="size-2 flex-none rounded-capsule border border-fg-subtle"
      />
    );
  return <StatusDot status={status} />;
}

export { AgentMark, PaneCard };
export type { PaneCardProps, PaneCardStatus, PaneCardView };
