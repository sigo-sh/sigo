import { spaceOfTerminal } from "@sigo/layout/contract";
import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { useComputers } from "../workbench/computers.ts";
import { captureFocus, returnFocus } from "../workbench/focus-return.ts";
import { layoutQuery } from "../workbench/layout-api.ts";
import { dialogComputers } from "../workbench/new-terminal.ts";
import { NewTerminalDialog, type CreatedTerminal } from "../workbench/new-terminal.tsx";
import { requestPaneFocus } from "../workbench/pane-requests.ts";
import { useShortcut } from "../workbench/shortcuts.ts";
import { useComputerClient } from "../workbench/workbench-context.ts";
import { spaceLink } from "../workbench/workbench-links.ts";

// 单个终端页的新建终端（SIGO-97 B3）：终端页没有窗格区，⌘T 和 ⌘K「新建终端」由这里接。
// 默认落在这个终端所在的 Space，新终端放新标签；建好后换到那个 Space，新窗格拿到焦点。

export function StandaloneNewTerminal({
  directory,
  reference,
}: {
  directory: TerminalDirectory;
  /** 页面上打开的终端：默认落点取它所在的 Space 和 cwd。 */
  reference: TerminalReference;
}) {
  const { computers } = useComputers(directory);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const navigate = useNavigate();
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

  function created({ environmentId, coreId, spaceId, paneId }: CreatedTerminal) {
    setOpen(false);
    requestPaneFocus(paneId);
    // 落在另一台电脑上时换到那台电脑的工作台，否则留在这台电脑里换到新 Space。
    void navigate(spaceLink(environmentId, coreId, spaceId));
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
