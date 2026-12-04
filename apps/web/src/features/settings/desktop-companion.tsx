import { describeCompanionHolder, type CompanionStatus } from "@sigo/environment/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { Alert, AlertDescription, Skeleton } from "../../ui/index.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { useCompanionStatus } from "../environment/use-local-environment.ts";

// Companion status on the "Account & devices" page (shared by desktop and local browser): reads `/api/companion`
// from the local Companion and reports who runs it. No dedicated board: reuses Settings section headings and General row styling.

function describe({ host, ...holder }: CompanionStatus): { title: string; detail: string } {
  const { detail } = describeCompanionHolder({ host, ...holder });
  if (host === "desktop")
    return {
      title: "Companion is running",
      detail: `Managed by ${detail}. Keeps running in the background after closing the window so your phone can still connect to this computer.`,
    };
  return {
    title: "Companion is running from the CLI",
    detail: `${detail} is running Companion for this computer. Stopping it in that terminal takes this computer offline.`,
  };
}

/** Companion status section: whether managed by desktop or CLI; explains auto-recovery if unreadable while restarting. */
export function DesktopCompanion() {
  const companion = useCompanionStatus();
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  // Desktop: refetch local state when the host reports a Companion lifecycle change (restart or blocked by CLI).
  useEffect(
    () =>
      desktop?.onCompanionChange(() => {
        void queryClient.invalidateQueries({ queryKey: ["local-environment"] });
      }),
    [desktop, queryClient],
  );
  const text = companion.data && describe(companion.data);
  return (
    <section aria-labelledby="companion-heading" className="flex flex-col gap-2.5">
      <h2 id="companion-heading" className="m-0 text-body font-semibold">
        Companion
      </h2>
      {companion.isPending && <Skeleton className="h-15.5 w-full" />}
      {companion.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            Could not read Companion status. It may be restarting and will recover shortly; phones
            cannot connect to this computer in the meantime.
          </AlertDescription>
        </Alert>
      )}
      {text && (
        <div
          role="status"
          className="flex flex-col gap-0.5 rounded-card border border-line px-4 py-3.5"
        >
          <span className="text-body-lg font-medium text-fg">{text.title}</span>
          <span className="text-body-sm text-fg-muted">{text.detail}</span>
        </div>
      )}
    </section>
  );
}
