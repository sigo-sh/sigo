import { spaceOfTerminal } from "@sigo/layout/contract";
import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { computerLinks, useComputers } from "./computers.ts";
import { captureFocus, returnFocus } from "./focus-return.ts";
import { layoutQuery } from "./layout-api.ts";
import { dialogComputers } from "./new-terminal.ts";
import { NewTerminalDialog, type CreatedTerminal } from "./new-terminal.tsx";
import { requestPaneFocus } from "./pane-requests.ts";
import { environmentHref } from "./relay-route.ts";
import { useShortcut } from "./shortcuts.ts";
import { navigate, spaceHref } from "./workbench-route.ts";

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
  const local = reference.environmentId === directory.environmentId;
  const layout = useQuery(layoutQuery(local ? reference.environmentId : "", reference.coreId));
  const space = spaceOfTerminal(layout.data?.value, reference.address);
  const cwd = directory.cores
    .find(({ coreId }) => coreId === reference.coreId)
    ?.terminals.find(({ address }) => address === reference.address)?.cwd;

  useShortcut("new-terminal", () => {
    opener.current = captureFocus();
    setOpen(true);
  });

  function created({ environmentId, coreId, spaceId, paneId }: CreatedTerminal) {
    setOpen(false);
    requestPaneFocus(paneId);
    if (environmentId !== directory.environmentId)
      computerLinks(computers).open(environmentId, spaceHref(coreId, spaceId));
    else navigate(environmentHref(spaceHref(coreId, spaceId)));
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
