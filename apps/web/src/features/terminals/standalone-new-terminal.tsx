import { spaceOfTerminal } from "@sigo/layout/contract";
import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { useComputers } from "../workbench/computers.ts";
import { captureFocus, returnFocus } from "../workbench/focus-return.ts";
import { layoutQuery } from "../workbench/layout-api.ts";
import { dialogComputers } from "../workbench/new-terminal.ts";
import { NewTerminalDialog, type CreatedTerminal } from "../workbench/new-terminal.tsx";
import { useShortcut } from "../workbench/shortcuts.ts";
import { useOpenScene } from "../workbench/use-open-scene.ts";
import { useComputerClient } from "../workbench/workbench-context.ts";

// New terminal on the standalone terminal page (SIGO-97 B3): the terminal page has no pane area, so Cmd+T and Cmd+K "New terminal" are handled here.
// Defaults to this terminal's Space with the new terminal in a new tab; after creation, switches to that Space and focuses the new pane.

export function StandaloneNewTerminal({
  directory,
  reference,
}: {
  directory: TerminalDirectory;
  /** Terminal opened on this page: defaults placement to its Space and cwd. */
  reference: TerminalReference;
}) {
  const { computers } = useComputers(directory);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const openScene = useOpenScene();
  const local = reference.environmentId === directory.environmentId;
  const client = useComputerClient(reference.environmentId);
  const layout = useQuery(layoutQuery(local ? client : undefined, reference.coreId));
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
