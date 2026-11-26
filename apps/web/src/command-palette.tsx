import type { TerminalDirectory } from "@sigo/terminals/contract";
import { terminalHref } from "@sigo/terminals/contract";
import { useQueries } from "@tanstack/react-query";
import { Plus, Settings as SettingsIcon, Smartphone, SquareTerminal } from "lucide-react";
import { useState } from "react";

import {
  actionPaletteRows,
  filterPaletteRows,
  spacePaletteRows,
  terminalPaletteRows,
  type PaletteAction,
  type PaletteActionId,
  type PaletteSpace,
  type PaletteTerminal,
} from "./command-palette.ts";
import { computerSpaces } from "./computer-spaces.ts";
import { CreateSpaceDialog } from "./create-space.tsx";
import { AddPhoneDialog } from "./desktop-add-phone.tsx";
import { useInbox } from "./inbox-api.ts";
import { layoutQuery } from "./layout-api.ts";
import { environmentHref } from "./relay-route.ts";
import { runShortcut, shortcutActive, shortcutHint } from "./shortcuts.ts";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  SpaceTile,
  StatusDot,
} from "./ui/index.ts";
import { useDesktopAccount, stopAddPhone } from "./use-desktop.ts";
import { navigate, spaceHref } from "./workbench-route.ts";

// ⌘K 命令面板（Main 画板 F3 / DeskPalette）：侧栏搜索框和 ⌘K 共用。
// 搜当前可见电脑上的终端（Inbox 条目加普通 live 终端）、Space，以及新建终端、新建 Space、设置、添加手机这些动作。
// 新建终端和 ⌘T 是同一个动作：交给主区打开 DeskNewTerminal 弹窗。

const EMPTY_SPACE_NAMES: ReadonlyMap<string, string> = new Map();

function ActionIcon({ id }: { id: PaletteActionId }) {
  const Icon =
    id === "new-terminal"
      ? SquareTerminal
      : id === "new-space"
        ? Plus
        : id === "settings"
          ? SettingsIcon
          : Smartphone;
  return (
    <span className="grid size-4.5 flex-none place-items-center rounded-mark bg-fill-2 text-muted-foreground">
      <Icon aria-hidden="true" className="size-3.5" />
    </span>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  directory,
  spaceNames = EMPTY_SPACE_NAMES,
  settingsHref,
  addPhone,
  onDismiss,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 当前可见电脑；core 连不上时没有，只剩动作可用。 */
  directory: TerminalDirectory | undefined;
  /** 终端 → Space 名（F4）；与侧栏 Inbox 共用同一份映射。 */
  spaceNames?: ReadonlyMap<string, string>;
  /** 设置页入口；桌面和 Web 各用自己的设置壳。 */
  settingsHref: string;
  /** 桌面才有「添加手机」。 */
  addPhone: boolean;
  /** 用户关掉面板（Esc、点外面）时把焦点还给打开前的元素；选了结果不调用。 */
  onDismiss?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [addingPhone, setAddingPhone] = useState(false);
  const inbox = useInbox();
  const account = useDesktopAccount().data;
  // 与侧栏 Spaces 段共用同一组布局查询，结果进 React Query 缓存，不额外请求。
  const layouts = useQueries({
    queries: directory
      ? directory.cores.map(({ coreId }) => layoutQuery(directory.environmentId, coreId))
      : [],
  });
  const computer = directory?.name || "这台电脑";
  const spaces = directory
    ? computerSpaces(
        directory.cores,
        layouts.map(({ data }) => data),
      )
    : [];
  const terminals = directory
    ? terminalPaletteRows({
        environmentId: directory.environmentId,
        computer,
        cores: directory.cores,
        entries: inbox.inbox?.entries ?? [],
        spaceNames,
      })
    : [];
  // Web 上 ⌘, 留给浏览器，动作行也不写这个键位。
  const settingsHint = shortcutActive("settings") ? shortcutHint("settings") : undefined;
  const actions = actionPaletteRows({
    canCreateTerminal: spaces.length > 0,
    newTerminalHint: shortcutActive("new-terminal") ? shortcutHint("new-terminal") : undefined,
    canCreateSpace: Boolean(directory?.cores.length),
    addPhone,
    settingsHint,
  });
  const terminalRows = filterPaletteRows(terminals, query);
  const spaceRows = filterPaletteRows(spacePaletteRows(spaces, computer), query);
  const actionRows = filterPaletteRows(actions, query);

  function change(next: boolean) {
    onOpenChange(next);
    if (!next) {
      setQuery("");
      onDismiss?.();
    }
  }

  /** 选了结果就离开面板：焦点跟随新页面或新对话框，不还回打开前的元素。 */
  function close() {
    setQuery("");
    onOpenChange(false);
  }

  function chooseTerminal(row: PaletteTerminal) {
    close();
    navigate(environmentHref(terminalHref(row.reference)));
  }

  function chooseSpace(row: PaletteSpace) {
    close();
    navigate(environmentHref(spaceHref(row.coreId, row.spaceId)));
  }

  function chooseAction(row: PaletteAction) {
    close();
    if (row.id === "settings") {
      window.location.assign(settingsHref);
      return;
    }
    if (row.id === "new-space") {
      setCreatingSpace(true);
      return;
    }
    if (row.id === "new-terminal") {
      runShortcut("new-terminal");
      return;
    }
    setAddingPhone(true);
  }

  return (
    <>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent
          anchor="top"
          size="palette"
          showCloseButton={false}
          aria-describedby={undefined}
          className="gap-0 overflow-hidden p-0"
        >
          <DialogHeader className="sr-only">
            <DialogTitle>命令面板</DialogTitle>
            <DialogDescription>搜索终端、Space 或命令</DialogDescription>
          </DialogHeader>
          <Command shouldFilter={false} label="命令面板">
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="搜索终端、Space 或命令"
              aria-label="搜索终端、Space 或命令"
              autoFocus
            />
            <CommandList>
              <CommandEmpty>没有找到结果</CommandEmpty>
              {terminalRows.length > 0 && (
                <CommandGroup heading="终端">
                  {terminalRows.map((row) => (
                    <CommandItem
                      key={row.id}
                      value={row.id}
                      onSelect={() => chooseTerminal(row)}
                      className="h-9 gap-2.5 px-2.5"
                    >
                      <SpaceTile name={row.tile} />
                      <span className="flex min-w-0 flex-1 items-baseline gap-2">
                        <span className="truncate font-medium">{row.title}</span>
                        <span className="min-w-0 truncate text-body-sm text-text-3">
                          {row.meta}
                        </span>
                      </span>
                      {row.status && <StatusDot status={row.status} variant="dot" />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {spaceRows.length > 0 && (
                <CommandGroup heading="Space">
                  {spaceRows.map((row) => (
                    <CommandItem
                      key={row.id}
                      value={row.id}
                      onSelect={() => chooseSpace(row)}
                      className="h-9 gap-2.5 px-2.5"
                    >
                      <SpaceTile name={row.name} />
                      <span className="flex min-w-0 flex-1 items-baseline gap-2">
                        <span className="truncate font-medium">{row.name}</span>
                        <span className="min-w-0 truncate text-body-sm text-text-3">
                          {row.meta}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {actionRows.length > 0 && (
                <CommandGroup heading="命令">
                  {actionRows.map((row) => (
                    <CommandItem
                      key={row.id}
                      value={row.id}
                      onSelect={() => chooseAction(row)}
                      className="h-9 gap-2.5 px-2.5"
                    >
                      <ActionIcon id={row.id} />
                      <span className="flex min-w-0 flex-1 items-baseline gap-2">
                        <span className="truncate font-medium">{row.label}</span>
                      </span>
                      {row.hint && <CommandShortcut>{row.hint}</CommandShortcut>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
            <div className="flex h-9 items-center gap-4 border-t border-hair px-4 text-caption text-text-3">
              <span>↑↓ 选择</span>
              <span>↵ 打开</span>
              <span className="flex-1" />
              <span>esc 关闭</span>
            </div>
          </Command>
        </DialogContent>
      </Dialog>
      {creatingSpace && directory && directory.cores.length > 0 && (
        <CreateSpaceDialog
          environmentId={directory.environmentId}
          cores={directory.cores}
          initialCore={directory.cores[0]?.coreId}
          suggestedName={`Space ${spaces.length + 1}`}
          onClose={() => setCreatingSpace(false)}
        />
      )}
      <AddPhoneDialog
        open={addingPhone}
        onOpenChange={(next) => {
          setAddingPhone(next);
          if (!next) stopAddPhone();
        }}
        account={account}
      />
    </>
  );
}
