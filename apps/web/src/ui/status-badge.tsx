import type * as React from "react";

import { cn } from "./lib/utils.ts";

/** Four agent states for a terminal: Needs you / In progress / Done / Idle. */
type Status = "attention" | "active" | "done" | "idle";

// Status colors are read only from this table; platform palettes live in token modes.
const TONE = {
  attention: "text-status-attention",
  active: "text-status-active",
  done: "text-status-done",
  idle: "text-status-idle",
} satisfies Record<Status, string>;

const LABEL = {
  attention: "Needs you",
  active: "In progress",
  done: "Done",
  idle: "Idle",
} satisfies Record<Status, string>;

/** Text color class for a status; shared by dots and badges using `bg-current`. */
function statusTone(status: Status) {
  return TONE[status];
}

/** Display label for a status (used in Inbox group headers, etc.). */
function statusLabel(status: Status) {
  return LABEL[status];
}

interface StatusDotProps extends Omit<React.ComponentProps<"span">, "children"> {
  status: Status;
  /**
   * `glyph`: 14px status glyph at the start of Inbox rows on the MainCards board (hollow ring dot / progress arc / solid check / small dot);
   * `dot`: 6px solid dot (helper rows).
   */
  variant?: "glyph" | "dot";
}

/** Status glyph: purely decorative; screen readers rely on the enclosing group or StatusLabel. */
function StatusDot({ status, variant = "glyph", className, ...props }: StatusDotProps) {
  if (variant === "dot")
    return (
      <span
        data-slot="status-dot"
        data-tone={status}
        aria-hidden="true"
        className={cn("size-1.5 flex-none rounded-capsule bg-current", TONE[status], className)}
        {...props}
      />
    );
  return (
    <span
      data-slot="status-dot"
      data-tone={status}
      aria-hidden="true"
      className={cn("grid h-4.5 w-4 flex-none place-items-center", TONE[status], className)}
      {...props}
    >
      {status === "active" ? (
        // In progress: solid dot with a Tailwind `animate-ping` ring. Reduce Motion stops the loop at its end state (ring invisible, dot kept).
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-capsule bg-current opacity-75" />
          <span className="relative inline-flex size-1.5 rounded-capsule bg-current" />
        </span>
      ) : (
        <svg width="14" height="14" viewBox="0 0 16 16">
          {status === "attention" && (
            <>
              <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <circle cx="8" cy="8" r="2.6" fill="currentColor" />
            </>
          )}
          {status === "done" && (
            <>
              <circle cx="8" cy="8" r="6.5" fill="currentColor" />
              <path
                d="M5.3 8.2l1.8 1.8 3.6-3.8"
                fill="none"
                className="stroke-surface-ground"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}
          {status === "idle" && (
            <circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          )}
        </svg>
      )}
    </span>
  );
}

interface StatusLabelProps extends React.ComponentProps<"span"> {
  status: Status;
}

/** Status text: defaults to the status display label, or custom `children` (still colored by status). */
function StatusLabel({ status, className, children, ...props }: StatusLabelProps) {
  return (
    <span
      data-slot="status-label"
      data-tone={status}
      className={cn(TONE[status], className)}
      {...props}
    >
      {children ?? LABEL[status]}
    </span>
  );
}

export { StatusDot, StatusLabel, statusLabel, statusTone };
export type { Status, StatusDotProps, StatusLabelProps };
