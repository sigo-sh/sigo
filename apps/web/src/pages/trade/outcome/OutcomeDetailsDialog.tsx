import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import type { OutcomeSettlementDetails } from "@sigla/outcome";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@sigla/uikit/ui/dialog";

interface OutcomeDetailsDialogProps {
  readonly details: OutcomeSettlementDetails;
}

export function OutcomeDetailsDialog({ details }: OutcomeDetailsDialogProps): ReactElement {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="small"
          className="text-label h-6 shrink-0 px-2 font-normal"
        >
          <Trans>Details</Trans>
        </Button>
      </DialogTrigger>
      <DialogContent size="lg" className="max-h-[min(80vh,640px)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{details.title}</DialogTitle>
          <DialogDescription asChild>
            {details.kind === "available" ? (
              <p className="text-left leading-relaxed">{details.summary}</p>
            ) : (
              <p className="text-left leading-relaxed">
                <Trans>Settlement details are unavailable for this market.</Trans>
              </p>
            )}
          </DialogDescription>
        </DialogHeader>

        {details.kind === "available" && (
          <div className="text-body-lg flex flex-col gap-4">
            {details.rules.length > 0 && (
              <ol className="flex list-decimal flex-col gap-3 pl-5">
                {details.rules.map((rule) => (
                  <li key={rule.label} className="text-foreground leading-relaxed">
                    {rule.description}
                  </li>
                ))}
              </ol>
            )}

            {details.rules.length === 0 && details.sideLabels.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-muted-foreground text-label font-medium">
                  <Trans>Sides</Trans>
                </span>
                <div className="flex flex-wrap gap-2">
                  {details.sideLabels.map((label) => (
                    <span
                      key={label}
                      className="bg-fill-2 rounded-control text-label px-2 py-1 font-medium"
                    >
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {details.conclusion !== undefined && (
              <p className="text-foreground leading-relaxed font-medium">{details.conclusion}</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
