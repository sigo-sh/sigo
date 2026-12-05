import { layoutIds, spaceOfTerminal } from "@sigo/layout/contract";
import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useEffect, useRef, useState } from "react";

import { toast } from "../../ui/index.ts";
import { useComputers } from "../workbench/computers.ts";
import { captureFocus, returnFocus } from "../workbench/focus-return.ts";
import { directCreateErrorMessage, useLayout } from "../workbench/layout-api.ts";
import { dialogComputers } from "../workbench/new-terminal.ts";
import { NewTerminalDialog, type CreatedTerminal } from "../workbench/new-terminal.tsx";
import { useShortcut } from "../workbench/shortcuts.ts";
import { useOpenScene } from "../workbench/use-open-scene.ts";
import { useComputerClient } from "../workbench/workbench-context.ts";

// Direct new tab and New terminal dialog on the standalone terminal page (SIGO-97 B3):
// Cmd+T ("new-tab") directly creates a login-shell tab in this terminal's Space when it belongs to one;
// "new-terminal" opens the New terminal dialog defaulting to this terminal's Space and cwd.

export function StandaloneNewTerminal({
  directory,
  reference,
  refreshTerminals,
}: {
  directory: TerminalDirectory;
  /** Terminal opened on this page: defaults placement to its Space and cwd. */
  reference: TerminalReference;
  refreshTerminals: () => void;
}) {
  const { computers } = useComputers(directory);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const openScene = useOpenScene();
  const local = reference.environmentId === directory.environmentId;
  const client = useComputerClient(reference.environmentId);
  const { layout, edit, refresh } = useLayout(local ? client : undefined, reference.coreId);
  const space = spaceOfTerminal(layout.data?.value, reference.address);
  const cwd = directory.cores
    .find(({ coreId }) => coreId === reference.coreId)
    ?.terminals.find(({ address }) => address === reference.address)?.cwd;

  const target = JSON.stringify([
    reference.environmentId,
    reference.coreId,
    reference.address,
    space?.spaceId,
  ]);
  const newTabBlocked =
    !local || !space
      ? "No active Space"
      : edit.isPending
        ? "Saving layout changes"
        : !layout.data || layout.isError
          ? "Layout is currently not editable"
          : undefined;

  function createNewTab(): void | false {
    if (newTabBlocked || !space || !layout.data || submitting.current) return false;
    const focusBefore = captureFocus();
    const id = crypto.randomUUID();
    submitting.current = true;
    edit.mutate(
      {
        version: layout.data.version,
        intent: {
          kind: "create-terminal",
          id,
          placement: {
            kind: "tab-current-directory",
            spaceId: space.spaceId,
            terminal: reference.address,
          },
          run: { kind: "shell" },
          worktree: null,
        },
      },
      {
        onSuccess: ({ obsolete, createdTabId, createdPaneId }) => {
          if (obsolete) {
            toast.error("Target Space is no longer available.");
            return;
          }
          refreshTerminals();
          if (!mounted.current) return;
          const active = captureFocus();
          if (active && active !== focusBefore) return;
          const ids = layoutIds({ id });
          openScene({
            kind: "workspace",
            environmentId: reference.environmentId,
            coreId: reference.coreId,
            spaceId: space.spaceId,
            tabId: createdTabId ?? ids.tabId,
            paneId: createdPaneId ?? ids.paneId,
          });
        },
        onError: (error) => {
          const failure = directCreateErrorMessage("tab", error);
          toast.error(failure.message);
          if (failure.outcomeUnknown) {
            refreshTerminals();
            refresh();
          }
        },
        onSettled: () => {
          submitting.current = false;
        },
      },
    );
  }

  useShortcut("new-tab", createNewTab, {
    available: !newTabBlocked,
    target,
    ...(space?.name && { targetLabel: space.name }),
    ...(newTabBlocked && { unavailableReason: newTabBlocked }),
  });

  useShortcut(
    "new-terminal",
    () => {
      opener.current = captureFocus();
      setOpen(true);
    },
    { target },
  );

  function created({ environmentId, coreId, spaceId, tabId, paneId }: CreatedTerminal) {
    setOpen(false);
    // If created on another computer, switch to that computer's workbench; otherwise stay on this computer and switch to the new Space.
    openScene({
      kind: "workspace",
      environmentId,
      coreId,
      spaceId,
      ...(tabId && { tabId }),
      paneId,
    });
  }

  if (!open) return null;
  return (
    <NewTerminalDialog
      computers={dialogComputers(directory, computers)}
      current={
        local && space
          ? {
              environmentId: reference.environmentId,
              coreId: reference.coreId,
              spaceId: space.spaceId,
              cwd,
            }
          : undefined
      }
      focused={undefined}
      initialPlacement="tab"
      onCreated={created}
      onClose={() => {
        setOpen(false);
        returnFocus(opener.current);
      }}
    />
  );
}
