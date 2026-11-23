import type { JSX } from "react";

import { usePresentationError } from "@sigla/trade-settings";

interface PresentationErrorMessageProps {
  readonly summary: string;
  readonly cause: unknown;
}

export function PresentationErrorMessage({
  summary,
  cause,
}: PresentationErrorMessageProps): JSX.Element {
  const error = usePresentationError({ summary, cause });

  return (
    <span className="flex flex-col gap-1">
      <span>{error.summary}</span>
      {error.detail && (
        <span className="text-muted-foreground break-words" data-testid="technical-error-detail">
          {error.detail}
        </span>
      )}
    </span>
  );
}
