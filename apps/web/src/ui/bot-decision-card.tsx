import {
  formatDecisionResolvedLine,
  type BotDecisionAnswer,
  type BotDecisionCardView,
} from "@sigo/bots/contract";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  FileText,
  HelpCircle,
  Lock,
  Moon,
  Package,
  Reply,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
  Terminal,
} from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "./lib/utils.ts";

export interface BotDecisionCardProps {
  readonly card: BotDecisionCardView;
  /** Current device label used to distinguish local settlement vs `"Approved on <Device>"`. */
  readonly currentDeviceLabel?: string | undefined;
  /** Relative time label for open/settled timestamps (e.g., `"waiting 1 min"`, `"2 min ago"`). */
  readonly timeLabel?: string | undefined;
  /** Disable actions while a CAS mutation is in flight. */
  readonly pending?: boolean | undefined;
  /** Answer a pending card via optimistic CAS. */
  readonly onAnswer?: ((answer: BotDecisionAnswer) => void) | undefined;
  /** Open the underlying coding terminal (`"Open terminal"`). */
  readonly onOpenTerminal?: (() => void) | undefined;
  /** Send a quoted reply routed to the task's active coding terminal. */
  readonly onReply?: ((text: string) => void) | undefined;
  /** Optional external reply button handler (for example, focusing the chat composer with quote context). */
  readonly onStartReply?: (() => void) | undefined;
  /** Optional Live preview click handler (Stage 4 Delivery evidence). */
  readonly onOpenPreview?: (() => void) | undefined;
  /** Optional rich interactive body for `setting` cards (Connect services, Automations, Repo binding). */
  readonly settingContent?: ReactNode | undefined;
  readonly className?: string | undefined;
}

type InlineComposeMode = "reply" | "decline" | "retry_direction" | "request_changes" | null;

function visualStateOf(
  card: BotDecisionCardView,
  elsewhere: boolean,
): "open" | "resolved" | "resolvedElsewhere" | "stale" {
  if (card.status === "pending") return "open";
  if (card.status === "answered") return elsewhere ? "resolvedElsewhere" : "resolved";
  return "stale";
}

function kindMetaOf(
  card: BotDecisionCardView,
  stale: boolean,
): {
  readonly label: string;
  readonly toneClass: string;
} {
  if (stale) {
    return {
      label: card.status === "expired" ? "Expired" : "Stale request",
      toneClass: "text-fg-subtle",
    };
  }
  switch (card.kind) {
    case "question":
      return { label: "Question", toneClass: "text-status-attention" };
    case "guardrail":
      return { label: "Guardrail · needs approval", toneClass: "text-status-attention" };
    case "delivery":
      return { label: "To review", toneClass: "text-status-attention" };
    case "error":
      return { label: "Failed", toneClass: "text-danger" };
    case "setting":
      return { label: "Setting", toneClass: "text-fg-muted" };
  }
}

function KindIcon({ kind }: { readonly kind: BotDecisionCardView["kind"] }) {
  switch (kind) {
    case "question":
      return <HelpCircle aria-hidden="true" className="size-3.5 flex-none" />;
    case "guardrail":
      return <ShieldAlert aria-hidden="true" className="size-3.5 flex-none" />;
    case "delivery":
      return <Package aria-hidden="true" className="size-3.5 flex-none" />;
    case "error":
      return <AlertTriangle aria-hidden="true" className="size-3.5 flex-none" />;
    case "setting":
      return <SlidersHorizontal aria-hidden="true" className="size-3.5 flex-none" />;
  }
}

const BTN_BASE =
  "inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-capsule border-0 px-3.5 text-label font-semibold whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-line-focus disabled:cursor-default disabled:opacity-60";

/**
 * Shared Bot DecisionCard component matching `docs/design/BotDecisionCard.dc.html` (Decisions 0024, 0050, 0055, 0056).
 * Supports all 5 variants (`question`, `guardrail`, `delivery`, `error`, `setting`) and 4 states
 * (`open`, `resolved`, `resolvedElsewhere`, `stale` / `Expired`). Guardrail approval requires
 * explicit click or `Cmd+Enter` (`Ctrl+Enter` on non-Mac) and never approves on bare `Enter`.
 */
export function BotDecisionCard({
  card,
  currentDeviceLabel,
  timeLabel,
  pending = false,
  onAnswer,
  onOpenTerminal,
  onReply,
  onStartReply,
  onOpenPreview,
  settingContent,
  className,
}: BotDecisionCardProps) {
  const [composeMode, setComposeMode] = useState<InlineComposeMode>(null);
  const [draft, setDraft] = useState("");

  const resolvedInfo = formatDecisionResolvedLine(card, currentDeviceLabel);
  const visualState = visualStateOf(card, resolvedInfo.elsewhere);
  const isStale = visualState === "stale";
  const isLine = visualState === "resolved" || visualState === "resolvedElsewhere";
  const disabled = isStale || pending;
  const taskLabel = card.taskNumber !== undefined ? `#${card.taskNumber}` : "";
  const { label: kindLabel, toneClass } = kindMetaOf(card, isStale);

  if (isLine) {
    return (
      <section
        data-slot="bot-decision-card"
        data-card-id={card.id}
        data-task-id={card.taskId}
        data-kind={card.kind}
        data-state={visualState}
        aria-label={`${kindLabel}${taskLabel ? ` ${taskLabel}` : ""} ${card.payload.title}`}
        className={cn(
          "box-border flex w-full max-w-160 items-center gap-2 rounded-card px-3 py-2 text-body-sm text-fg-muted ring-1 ring-line-hair",
          className,
        )}
      >
        {visualState === "resolvedElsewhere" ? (
          <Smartphone aria-hidden="true" className="size-3.5 flex-none text-fg-subtle" />
        ) : (
          <CheckCircle2 aria-hidden="true" className="size-3.5 flex-none text-status-done" />
        )}
        <span data-slot="decision-resolved-text" className="min-w-0 truncate text-fg-muted">
          {resolvedInfo.text}
        </span>
        {taskLabel && (
          <span className="flex-none font-mono text-caption text-fg-subtle">{taskLabel}</span>
        )}
        {timeLabel && (
          <span className="ml-auto flex-none text-caption text-fg-subtle">{timeLabel}</span>
        )}
      </section>
    );
  }

  function submitInlineCompose() {
    const trimmed = draft.trim();
    if (!trimmed || disabled) return;
    if (composeMode === "reply") {
      if (card.kind === "question" && onAnswer && !onReply) {
        onAnswer({ kind: "text", text: trimmed });
      } else {
        onReply?.(trimmed);
      }
    } else if (composeMode === "decline") {
      onAnswer?.({ decision: "reject", note: trimmed });
    } else if (composeMode === "retry_direction") {
      onAnswer?.({ decision: "retry_direction", instruction: trimmed });
    } else if (composeMode === "request_changes") {
      onAnswer?.({ decision: "request_changes", note: trimmed });
    }
    setDraft("");
    setComposeMode(null);
  }

  function handleCardKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (disabled) return;
    const isExplicitCmdEnter = (event.metaKey || event.ctrlKey) && event.key === "Enter";
    if (card.kind === "guardrail") {
      if (isExplicitCmdEnter && composeMode === null) {
        event.preventDefault();
        onAnswer?.({ decision: "approve" });
      }
      return;
    }
    if (card.kind === "delivery" && isExplicitCmdEnter && composeMode === null) {
      event.preventDefault();
      onAnswer?.({ decision: "approve_merge" });
    }
  }

  function handleGuardrailApproveKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    // Decision 0050: Guardrail approval requires explicit click or Cmd+Enter; bare Enter never approves.
    if (event.key === "Enter") {
      event.preventDefault();
      if ((event.metaKey || event.ctrlKey) && !disabled) {
        onAnswer?.({ decision: "approve" });
      }
    }
  }

  const hasTerminal =
    onOpenTerminal !== undefined &&
    (card.kind === "guardrail" ||
      card.kind === "error" ||
      (card.kind === "delivery" && card.payload.terminalRef !== undefined) ||
      (card.kind === "question" && card.payload.terminalRef !== undefined));

  const headerMeta = isStale
    ? ""
    : card.kind === "error"
      ? (card.payload.meta ?? timeLabel ?? "")
      : card.kind === "delivery"
        ? (card.payload.elapsedLabel ?? timeLabel ?? "")
        : (timeLabel ?? "");

  return (
    <section
      data-slot="bot-decision-card"
      data-card-id={card.id}
      data-task-id={card.taskId}
      data-kind={card.kind}
      data-state={visualState}
      tabIndex={card.kind === "guardrail" && !disabled ? 0 : undefined}
      onKeyDown={handleCardKeyDown}
      aria-label={`${kindLabel}${taskLabel ? ` ${taskLabel}` : ""} ${card.payload.title}`}
      className={cn(
        "box-border flex w-full max-w-160 flex-col gap-3 rounded-card p-3.5 text-body outline-none focus-visible:ring-2 focus-visible:ring-line-focus",
        isStale
          ? "bg-surface-card-dim text-fg-muted ring-1 ring-line-hair"
          : card.kind === "guardrail"
            ? "bg-surface-card text-fg ring-1 ring-status-attention-ring"
            : "bg-surface-card text-fg shadow-rest ring-1 ring-line-hair",
        className,
      )}
    >
      {/* Header */}
      <header className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            "inline-flex flex-none items-center gap-1.5 text-label font-semibold",
            toneClass,
          )}
        >
          <KindIcon kind={card.kind} />
          <span>{kindLabel}</span>
        </span>
        {taskLabel && (
          <span className="flex-none font-mono text-caption text-fg-subtle">{taskLabel}</span>
        )}
        <h3
          className={cn(
            "m-0 min-w-0 truncate text-body font-semibold",
            isStale ? "text-fg-muted" : "text-fg",
          )}
        >
          {card.payload.title}
        </h3>
        <span className="flex-1" />
        {card.kind === "delivery" &&
          (card.payload.additions !== undefined || card.payload.deletions !== undefined) && (
            <span className={cn("flex-none font-mono text-caption", isStale && "opacity-70")}>
              <span className="text-fg-diff-added">+{card.payload.additions ?? 0}</span>{" "}
              <span className="text-fg-diff-removed">−{card.payload.deletions ?? 0}</span>
            </span>
          )}
        {headerMeta && <span className="flex-none text-label text-fg-subtle">{headerMeta}</span>}
        {card.kind === "delivery" && hasTerminal && (
          <button
            type="button"
            disabled={disabled}
            data-slot="decision-open-terminal"
            onClick={onOpenTerminal}
            className="inline-flex h-6.5 flex-none cursor-pointer items-center gap-1.5 rounded-capsule border-0 bg-surface-popover px-3 text-label font-medium text-fg shadow-rest ring-1 ring-line-hair transition-colors outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus disabled:cursor-default disabled:text-fg-disabled"
          >
            <Terminal aria-hidden="true" className="size-3.5" />
            <span>Open terminal</span>
          </button>
        )}
      </header>

      {/* Expired / Stale banner */}
      {isStale && (
        <p
          data-slot="decision-stale-banner"
          className="m-0 flex items-center gap-1.5 rounded-inner bg-fill-faint px-2.5 py-1.5 text-label text-fg-muted"
        >
          <Ban aria-hidden="true" className="size-3.5 flex-none" />
          <span>{card.staleReason ?? "Expired · request is no longer active"}</span>
        </p>
      )}

      {/* Question body */}
      {card.kind === "question" && (
        <>
          <p className="m-0 text-body whitespace-pre-wrap">{card.payload.prompt}</p>
          <div role="group" aria-label="Quick options" className="flex flex-col gap-1.5">
            {card.payload.options.map((opt) => (
              <button
                key={opt.key}
                type="button"
                disabled={disabled}
                data-slot="decision-question-option"
                data-option-key={opt.key}
                onClick={() => onAnswer?.({ kind: "option", optionKey: opt.key, label: opt.label })}
                className="flex min-h-7.5 cursor-pointer items-center gap-2.5 rounded-capsule border-0 bg-surface-popover px-3.5 py-1 text-left text-body text-fg shadow-rest ring-1 ring-line-hair transition-colors outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus disabled:cursor-default disabled:text-fg-disabled"
              >
                <span className="font-mono text-caption text-fg-subtle">{opt.key}</span>
                <span className="min-w-0 flex-1">{opt.label}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Guardrail body */}
      {card.kind === "guardrail" && (
        <>
          <div
            data-slot="guardrail-rule-box"
            className={cn(
              "flex flex-col gap-0.5 rounded-inner px-2.5 py-2",
              isStale ? "bg-fill-faint" : "bg-status-attention-dim",
            )}
          >
            <span className="text-label text-fg-muted">Trigger rule</span>
            <span className="text-body font-medium">{card.payload.ruleLabel}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-label text-fg-subtle">Pending action</span>
            <pre
              className={cn(
                "m-0 rounded-inner bg-surface-terminal px-2.5 py-2 font-mono text-label break-all whitespace-pre-wrap",
                isStale ? "text-fg-terminal-dim" : "text-fg-terminal",
              )}
            >
              {card.payload.actionCommand}
            </pre>
            {card.payload.detail && (
              <span className="text-label text-fg-subtle">{card.payload.detail}</span>
            )}
          </div>
        </>
      )}

      {/* Error / Failed body */}
      {card.kind === "error" && (
        <>
          <p className="m-0 text-body whitespace-pre-wrap">{card.payload.summary}</p>
          {card.payload.tried.length > 0 && (
            <section aria-label="Tried so far" className="flex flex-col gap-1.5">
              <h4 className="m-0 text-label font-semibold text-fg-muted">Tried so far</h4>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {card.payload.tried.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-body">
                    <span
                      aria-hidden="true"
                      className="mt-2 size-1 flex-none rounded-capsule bg-fg-subtle"
                    />
                    <span className="min-w-0 flex-1">{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {card.payload.logRef && (
            <div className="flex items-center gap-2 rounded-inner bg-surface-card-dim px-2.5 py-1.5 text-fg-muted ring-1 ring-line-hair">
              <FileText aria-hidden="true" className="size-3.5 flex-none" />
              <span className="min-w-0 flex-1 truncate font-mono text-caption">
                {card.payload.logRef}
              </span>
            </div>
          )}
        </>
      )}

      {/* Delivery body (extensible seam for SIGO-373) */}
      {card.kind === "delivery" && (
        <>
          {card.payload.summary.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {card.payload.summary.map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-2 size-1 flex-none rounded-capsule bg-fg-subtle"
                  />
                  <span className="min-w-0 flex-1">{line}</span>
                </li>
              ))}
            </ul>
          )}
          {card.payload.criteria.length > 0 && (
            <section aria-label="Acceptance criteria" className="flex flex-col gap-1.5">
              <h4 className="m-0 text-label font-semibold text-fg-muted">
                Acceptance criteria{" "}
                <span className="font-normal text-fg-subtle">
                  {card.payload.criteria.filter((c) => c.status === "verified").length} /{" "}
                  {card.payload.criteria.length} verified
                </span>
              </h4>
              {card.payload.criteria.map((criterion) => (
                <div key={criterion.id} className="flex items-start gap-2">
                  <CheckCircle2
                    aria-label={criterion.status === "verified" ? "Met" : "Unverified"}
                    role="img"
                    className={cn(
                      "mt-0.5 size-3.5 flex-none",
                      criterion.status === "verified" ? "text-status-done" : "text-fg-subtle",
                    )}
                  />
                  <span className="min-w-0 flex-1">{criterion.text}</span>
                  {criterion.note && (
                    <span className="flex-none text-label text-fg-subtle">{criterion.note}</span>
                  )}
                </div>
              ))}
            </section>
          )}
          {card.payload.checks.length > 0 && (
            <section aria-label="Checks" className="flex flex-wrap gap-1.5">
              {card.payload.checks.map((check) => (
                <span
                  key={check}
                  className="inline-flex h-5.5 items-center gap-1.5 rounded-capsule bg-fill-chip px-2 text-label text-fg-muted"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 rounded-capsule",
                      isStale ? "bg-fg-subtle" : "bg-status-done",
                    )}
                  />
                  {check}
                </span>
              ))}
            </section>
          )}
          {card.payload.previewState && (
            <section
              aria-label="Live preview"
              className="flex items-center gap-2.5 rounded-inner bg-surface-card-dim px-2.5 py-2 ring-1 ring-line-hair"
            >
              {card.payload.previewState === "asleep" ? (
                <Moon aria-hidden="true" className="size-3.5 flex-none text-fg-muted" />
              ) : (
                <Lock aria-hidden="true" className="size-3.5 flex-none text-fg-muted" />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">
                  {card.payload.previewTitle ??
                    (card.payload.previewState === "asleep"
                      ? "Preview asleep"
                      : card.payload.previewState === "unavailable"
                        ? "Not previewable"
                        : "Live preview")}
                </span>
                {card.payload.previewNote && (
                  <span className="text-label text-fg-subtle">{card.payload.previewNote}</span>
                )}
              </span>
              {card.payload.previewState !== "unavailable" && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onOpenPreview}
                  className={cn(
                    BTN_BASE,
                    "bg-surface-popover font-medium text-fg shadow-rest ring-1 ring-line-hair hover:bg-fill-hover",
                  )}
                >
                  {card.payload.previewState === "asleep" ? "Wake and preview" : "Open preview"}
                </button>
              )}
            </section>
          )}
        </>
      )}

      {/* Setting body (extensible seam for SIGO-376/377) */}
      {card.kind === "setting" && (
        <>
          <p className="m-0 text-body whitespace-pre-wrap">{card.payload.prompt}</p>
          {settingContent}
        </>
      )}

      {/* Inline input for Reply / Decline with note / Try another approach / Request changes */}
      {composeMode !== null && !disabled && (
        <div
          data-slot="decision-inline-form"
          className="flex items-center gap-2 rounded-inner bg-surface-card-dim p-2 ring-1 ring-line-hair"
        >
          <input
            type="text"
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submitInlineCompose();
              } else if (event.key === "Escape") {
                setComposeMode(null);
                setDraft("");
              }
            }}
            aria-label={
              composeMode === "decline"
                ? "Reason for declining"
                : composeMode === "retry_direction"
                  ? "New direction"
                  : composeMode === "request_changes"
                    ? "Requested changes"
                    : "Reply to decision"
            }
            placeholder={
              composeMode === "decline"
                ? "Explain why to decline…"
                : composeMode === "retry_direction"
                  ? "Describe another approach to try…"
                  : composeMode === "request_changes"
                    ? "Describe the changes you want…"
                    : "Reply directly to this task…"
            }
            className="h-7 min-w-0 flex-1 rounded-capsule border-0 bg-surface-popover px-3 text-body text-fg ring-1 ring-line-hair outline-none focus-visible:ring-2 focus-visible:ring-line-focus"
          />
          <button
            type="button"
            onClick={() => {
              setComposeMode(null);
              setDraft("");
            }}
            className={cn(BTN_BASE, "bg-transparent font-medium text-fg-muted hover:bg-fill-hover")}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={draft.trim().length === 0}
            onClick={submitInlineCompose}
            className={cn(BTN_BASE, "bg-accent text-fg-on-accent hover:opacity-90")}
          >
            Send
          </button>
        </div>
      )}

      {/* Footer */}
      <footer className="flex items-center gap-2 pt-1">
        <button
          type="button"
          disabled={disabled}
          data-slot="decision-reply-button"
          onClick={() => {
            if (onStartReply) onStartReply();
            else setComposeMode((mode) => (mode === "reply" ? null : "reply"));
          }}
          className={cn(
            BTN_BASE,
            "-ml-1.5 bg-transparent px-1.5 font-medium text-fg-muted hover:bg-fill-hover hover:text-fg disabled:text-fg-disabled",
          )}
        >
          <Reply aria-hidden="true" className="size-3.5" />
          <span>Reply</span>
        </button>

        <span className="flex-1" />

        <div className="flex items-center gap-2">
          {card.kind === "guardrail" && (
            <>
              {hasTerminal && (
                <button
                  type="button"
                  disabled={disabled}
                  data-slot="decision-open-terminal"
                  onClick={onOpenTerminal}
                  className={cn(
                    BTN_BASE,
                    "bg-transparent px-1.5 font-medium text-accent hover:bg-fill-hover disabled:text-fg-disabled",
                  )}
                >
                  Open terminal
                </button>
              )}
              <button
                type="button"
                disabled={disabled}
                data-slot="decision-decline-button"
                onClick={() => setComposeMode((mode) => (mode === "decline" ? null : "decline"))}
                className={cn(
                  BTN_BASE,
                  "bg-surface-popover font-medium text-fg shadow-rest ring-1 ring-line-hair hover:bg-fill-hover disabled:text-fg-disabled",
                )}
              >
                Decline with note…
              </button>
              <button
                type="button"
                disabled={disabled}
                data-slot="decision-approve-button"
                aria-keyshortcuts="Meta+Enter"
                onKeyDown={handleGuardrailApproveKeyDown}
                onClick={() => onAnswer?.({ decision: "approve" })}
                className={cn(
                  BTN_BASE,
                  isStale
                    ? "bg-fill-faint text-fg-disabled"
                    : "bg-accent text-fg-on-accent hover:opacity-90",
                )}
              >
                <span>Approve</span>
                <kbd className="ml-0.5 font-sans text-caption font-normal opacity-75">⌘⏎</kbd>
              </button>
            </>
          )}

          {card.kind === "error" && (
            <>
              <button
                type="button"
                disabled={disabled}
                data-slot="decision-cancel-task"
                onClick={() => onAnswer?.({ decision: "cancel_task" })}
                className={cn(
                  BTN_BASE,
                  "bg-transparent font-medium text-danger hover:bg-fill-hover disabled:text-fg-disabled",
                )}
              >
                Cancel task
              </button>
              <button
                type="button"
                disabled={disabled}
                data-slot="decision-retry-direction"
                onClick={() =>
                  setComposeMode((mode) => (mode === "retry_direction" ? null : "retry_direction"))
                }
                className={cn(
                  BTN_BASE,
                  "bg-surface-popover font-medium text-fg shadow-rest ring-1 ring-line-hair hover:bg-fill-hover disabled:text-fg-disabled",
                )}
              >
                Try another approach…
              </button>
              {hasTerminal && (
                <button
                  type="button"
                  disabled={disabled}
                  data-slot="decision-open-terminal"
                  onClick={onOpenTerminal}
                  className={cn(
                    BTN_BASE,
                    isStale
                      ? "bg-fill-faint text-fg-disabled"
                      : "bg-accent text-fg-on-accent hover:opacity-90",
                  )}
                >
                  Open terminal
                </button>
              )}
            </>
          )}

          {card.kind === "delivery" && (
            <>
              <button
                type="button"
                disabled={disabled}
                data-slot="decision-request-changes"
                onClick={() =>
                  setComposeMode((mode) => (mode === "request_changes" ? null : "request_changes"))
                }
                className={cn(
                  BTN_BASE,
                  "bg-surface-popover font-medium text-fg shadow-rest ring-1 ring-line-hair hover:bg-fill-hover disabled:text-fg-disabled",
                )}
              >
                Request changes…
              </button>
              <button
                type="button"
                disabled={disabled}
                data-slot="decision-approve-merge"
                aria-keyshortcuts="Meta+Enter"
                onClick={() => onAnswer?.({ decision: "approve_merge" })}
                className={cn(
                  BTN_BASE,
                  isStale
                    ? "bg-fill-faint text-fg-disabled"
                    : "bg-accent text-fg-on-accent hover:opacity-90",
                )}
              >
                <span>Approve merge</span>
                <kbd className="ml-0.5 font-sans text-caption font-normal opacity-75">⌘⏎</kbd>
              </button>
            </>
          )}

          {card.kind === "setting" && (
            <>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onAnswer?.({ decision: "later" })}
                className={cn(
                  BTN_BASE,
                  "bg-surface-popover font-medium text-fg shadow-rest ring-1 ring-line-hair hover:bg-fill-hover disabled:text-fg-disabled",
                )}
              >
                {card.payload.secondaryLabel ?? "Later"}
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onAnswer?.({ decision: "confirm" })}
                className={cn(
                  BTN_BASE,
                  isStale
                    ? "bg-fill-faint text-fg-disabled"
                    : "bg-accent text-fg-on-accent hover:opacity-90",
                )}
              >
                {card.payload.primaryLabel}
              </button>
            </>
          )}
        </div>
      </footer>
    </section>
  );
}
