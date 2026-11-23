import type { JSX } from "react";

import { cn } from "@sigla/uikit/lib/utils";

export type PositionTpslDialogIconName = "chevD" | "info";

export function PositionTpslDialogIcon({
  name,
  className,
}: {
  readonly name: PositionTpslDialogIconName;
  readonly className?: string;
}): JSX.Element {
  const p = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      className={cn("block shrink-0", className)}
      aria-hidden="true"
    >
      {name === "chevD" && <path {...p} d="M6 9l6 6 6-6" />}
      {name === "info" && (
        <>
          <circle {...p} cx="12" cy="12" r="9" />
          <path {...p} d="M12 11v5M12 8h.01" />
        </>
      )}
    </svg>
  );
}
