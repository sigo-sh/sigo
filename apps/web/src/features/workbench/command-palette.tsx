import { isNavigationShortcut, type ShortcutId } from "@sigo/keymap";
import type { InboxEntry } from "@sigo/terminals/contract";
import { useQueries } from "@tanstack/react-query";
import { Command as CommandIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import {
  Button,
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
  toast,
} from "../../ui/index.ts";
import { useStopAddPhone } from "../devices/add-phone.ts";
import { AddPhoneDialog } from "../devices/desktop-add-phone.tsx";
import { computerClient } from "../environment/environment-api.ts";
import { useTerminalNavigation } from "../inbox/use-inbox-navigation.ts";
import {
  filterPaletteRows,
  highlightMatch,
  newSpaceTarget,
  spacePaletteRows,
  terminalPaletteRows,
  type PaletteSpace,
  type PaletteTerminal,
} from "./command-palette.ts";
import { computerSpaces } from "./computer-spaces.ts";
import type { Computer } from "./computers.ts";
import { useCreateSpace, creationIdFor, spaceCreationFailure } from "./create-space.ts";
import { focusedTerminalCwd, useFocusedTerminal } from "./focused-terminal.ts";
import { layoutQuery } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { useSplitBeside } from "./pane-requests.ts";
import {
  canRunShortcut,
  captureTargetedShortcut,
  isApple,
  isComposingKey,
  runShortcut,
  useShortcut,
} from "./shortcuts.ts";
// ⌘K 命令面板（MainCards 画板 F3 / DeskPalette）：侧栏搜索框和 ⌘K 共用。
// 搜当前可见电脑上的终端（Inbox 条目加普通 live 终端）、Space，以及新建终端、新建 Space、设置、添加手机这些动作。
// 「可见电脑」跟随侧栏的「全部电脑」筛选（SIGO-112），输入框右侧的标签写出当前范围。
// 新建终端和 ⌘T 是同一个动作：交给主区打开 DeskNewTerminal 弹窗；没有接上 ⌘T 处理器时不列。
// 对终端行按 ⌘↵（Windows / Linux 上 Ctrl+↵）在主区焦点窗格右侧打开它（split-pane），只限主区那个 core 的终端。
import { useActionPresentation, type PresentedAction } from "./use-action-presentation.ts";
import { useOpenScene } from "./use-open-scene.ts";
import { useWorkbench } from "./workbench-context.ts";
import { useWorkbenchOverlays } from "./workbench-overlays.tsx";

const EMPTY_SPACE_NAMES: ReadonlyMap<string, string> = new Map();

/** 行标题里的命中片段用强调色（DeskPalette 画板）。 */
function Highlighted({ text, query }: { text: string; query: string }): ReactNode {
  const { pre, hit, post } = highlightMatch(text, query);
  if (!hit) return text;
  return (
    <>
      {pre}
      <mark data-slot="palette-hit" className="bg-transparent text-accent">
        {hit}
      </mark>
      {post}
    </>
  );
}

function PaletteActionItem({
  action,
  query,
  onSelect,
}: {
  action: PresentedAction;
  query: string;
  onSelect: () => void;
}) {
  return (
    <CommandItem
      value={action.id}
      disabled={!!action.unavailable || action.local}
      onSelect={onSelect}
      className="min-h-9 gap-2.5 px-2.5 py-1 data-[disabled=true]:opacity-100"
    >
      <CommandIcon aria-hidden="true" className="size-3.5 flex-none text-fg-muted" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">
          <Highlighted text={action.label} query={query} />
        </span>
        <span className="text-caption text-fg-muted">
          {action.scope} · {action.target} ·{" "}
          {action.unavailable ? `Unavailable · ${action.unavailable}` : action.condition}
          {action.unavailable && action.unavailable !== action.condition
            ? ` · ${action.condition}`
            : ""}
          {action.local && !action.unavailable ? " · Runs in terminal" : ""}
        </span>
      </span>
      <CommandShortcut className="flex max-w-44 flex-wrap justify-end gap-x-2 whitespace-normal">
        {action.bindings.length > 0
          ? action.bindings.map((binding, index) => (
              <span key={binding}>{index > 0 ? `Alias ${binding}` : binding}</span>
            ))
          : "Unbound"}
        {action.mode && <span>{action.mode}</span>}
      </CommandShortcut>
    </CommandItem>
  );
}

/** ⌘↵ / Ctrl+↵；输入法组字时的回车不算。 */
function isSplitEnter(event: KeyboardEvent) {
  return (
    event.key === "Enter" &&
    (isApple ? event.metaKey : event.ctrlKey) &&
    !event.nativeEvent.isComposing
  );
}

export function CommandPalette({
  open,
  generation,
  onOpenChange,
  computers,
  scope,
  filtered,
  entries,
  spaceNames = EMPTY_SPACE_NAMES,
  selectedSpace,
}: {
  open: boolean;
  generation: number;
  onOpenChange: () => void;
  /** 按筛选可见的电脑；读不到目录的电脑只剩动作可用。 */
  computers: readonly Computer[];
  /** 搜索范围：「全部电脑」或筛选出的那台电脑名。 */
  scope: string;
  /** 侧栏筛选到了一台电脑：新建 Space 落在那台，否则落本机。 */
  filtered: boolean;
  /** 可见电脑合起来的 Inbox 条目（与侧栏同一份）。 */
  entries: readonly InboxEntry[];
  /** 终端 → Space 名（F4）；与侧栏 Inbox 共用同一份映射。 */
  spaceNames?: ReadonlyMap<string, string>;
  /** 侧栏选中的 Space：⌘K 新建 Space 与组头 `+` 共用落点规则（SIGO-195 review A2）。 */
  selectedSpace?: { environmentId: string; coreId: string } | undefined;
}) {
  const [query, setQuery] = useState("");
  // cmdk 当前选中的行；⌘↵ 作用于它。
  const [selected, setSelected] = useState("");
  // 面板关上时清查询。以打开代次重挂焦点陷阱，退场动画里重开也会聚焦搜索框。
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setQuery("");
  }
  const [addingPhone, setAddingPhone] = useState<number>();
  const createSpace = useCreateSpace();
  // 连点两下只发一次：mutation 的 isPending 要等下一次渲染。
  const creating = useRef(false);
  // 同一次手势的 id 保留到成功：响应丢失后用户再点「＋」复用同一个 id，不会建第二个 Space/终端。
  const pendingId = useRef<string | undefined>(undefined);
  const pendingUnknown = useRef(false);
  const workbench = useWorkbench();
  const openScene = useOpenScene();
  const openTerminal = useTerminalNavigation();
  const { forgetFocus, ownsFocus, restoreFocus } = useWorkbenchOverlays();
  const closeAction = useRef<
    | {
        generation: number;
        run?: () => boolean;
      }
    | undefined
  >(undefined);
  const stopAddPhone = useStopAddPhone();
  const shown = computers.flatMap(({ directory, name, status }) =>
    directory ? [{ directory, name, status }] : [],
  );
  // 与侧栏 Spaces 段共用同一组布局查询，结果进 React Query 缓存，不额外请求；
  // 离线电脑和断线机器不挂轮询（SIGO-195 review A5）。
  const cores = shown.flatMap(({ directory, status }) =>
    directory.cores.map((core) => ({
      environmentId: directory.environmentId,
      core,
      enabled: layoutReadable(status, core.machine),
    })),
  );
  const layouts = useQueries({
    queries: cores.map(({ environmentId, core, enabled }) =>
      layoutQuery(computerClient(workbench, environmentId), core.coreId, enabled),
    ),
  });
  const layoutOf = new Map(
    cores.map(({ environmentId, core }, index) => [
      `${environmentId}\n${core.coreId}`,
      layouts[index]?.data,
    ]),
  );
  const perComputer = shown.map(({ directory, name }) => ({
    directory,
    name,
    spaces: computerSpaces(
      directory.cores,
      directory.cores.map(({ coreId }) => layoutOf.get(`${directory.environmentId}\n${coreId}`)),
    ),
  }));
  const terminals = perComputer.flatMap(({ directory, name }) =>
    terminalPaletteRows({
      environmentId: directory.environmentId,
      computer: name,
      cores: directory.cores,
      entries,
      spaceNames,
    }),
  );
  // 新建 Space 落在筛选出的那台电脑，「全部电脑」时落本机；组内优先焦点终端所在的 core。
  const focus = useFocusedTerminal();
  const spaceHome = newSpaceTarget(computers, filtered, focus, selectedSpace);
  const splitBeside = useSplitBeside();
  useShortcut("new-space", createSpaceNow, {
    available: !!spaceHome && !createSpace.isPending,
    ...(spaceHome && {
      target: JSON.stringify([spaceHome.directory.environmentId, spaceHome.coreId]),
    }),
    ...(spaceHome
      ? { targetLabel: spaceHome.directory.name || "This computer" }
      : { unavailableReason: "No available core" }),
  });
  const actions = useActionPresentation();
  const terminalRows = filterPaletteRows(terminals, query);
  const spaceRows = filterPaletteRows(
    perComputer.flatMap(({ directory, name, spaces: rows }) =>
      spacePaletteRows(rows, name, directory.environmentId),
    ),
    query,
  );
  const actionRows = filterPaletteRows(actions, query);

  function change(next: boolean) {
    if (!next) onOpenChange();
  }

  function closeForNavigation() {
    forgetFocus(generation);
    onOpenChange();
  }

  /** ⌘↵：选中的是主区那个 core 的终端时，在焦点窗格右侧打开；其他行照常由 ↵ 处理。 */
  function splitSelected(event: KeyboardEvent<HTMLDivElement>) {
    if (!isSplitEnter(event) || !canRunShortcut(event.nativeEvent) || !splitBeside) return;
    const row = terminalRows.find(({ id }) => id === selected);
    if (
      !row ||
      row.reference.environmentId !== splitBeside.environmentId ||
      row.reference.coreId !== splitBeside.coreId
    )
      return;
    event.preventDefault();
    closeForNavigation();
    splitBeside.split(row.reference.address);
  }

  function chooseTerminal(row: PaletteTerminal) {
    closeForNavigation();
    // 与 Inbox 行同一条路（SIGO-298）：布局里有它就切到它的窗格（本机就地呈现，无中间帧），否则进单终端页。
    void openTerminal(row.reference);
  }

  function chooseSpace(row: PaletteSpace) {
    closeForNavigation();
    openScene({
      kind: "workspace",
      environmentId: row.environmentId,
      coreId: row.coreId,
      spaceId: row.spaceId,
    });
  }

  /** 一步新建（SIGO-197）：直接建 Space、首个标签和 shell；目标机上焦点终端的 cwd 作为启动目录。 */
  function createSpaceNow() {
    if (!spaceHome || creating.current) return false;
    creating.current = true;
    pendingId.current = creationIdFor(pendingId.current);
    const { directory, coreId } = spaceHome;
    const environmentId = directory.environmentId;
    createSpace.mutate(
      {
        client: computerClient(workbench, environmentId),
        environmentId,
        coreId,
        id: pendingId.current,
        cwd: focusedTerminalCwd(environmentId, coreId),
      },
      {
        onSuccess: (created) => {
          pendingId.current = undefined;
          pendingUnknown.current = false;
          creating.current = false;
          openScene({
            kind: "workspace",
            environmentId,
            coreId: created.coreId,
            spaceId: created.spaceId,
            ...(created.tabId && { tabId: created.tabId }),
            ...(created.paneId && { paneId: created.paneId }),
          });
        },
        onError: async (error) => {
          try {
            const failure = await spaceCreationFailure(error, pendingUnknown.current);
            pendingUnknown.current = failure.uncertain;
            toast.error(failure.message);
          } finally {
            creating.current = false;
          }
        },
      },
    );
  }

  function chooseAction(row: PresentedAction) {
    if (row.unavailable || row.local) return;
    if (row.id === "add-phone") {
      closeAction.current = { generation };
      setAddingPhone(generation);
      onOpenChange();
      return;
    }
    chooseShortcut(row.id);
  }

  function chooseShortcut(id: ShortcutId) {
    if (
      id === "rename-tab" ||
      id === "move-tab" ||
      id === "resize-split" ||
      isNavigationShortcut(id)
    ) {
      // 动作要把焦点交给面板外的目标，先撤掉焦点陷阱。
      const run = captureTargetedShortcut(id);
      if (!run) return;
      closeAction.current = { generation, run };
      onOpenChange();
      return;
    }
    if (!runShortcut(id)) return;
    if (id === "settings" || id === "keyboard-settings") closeAction.current = { generation };
    onOpenChange();
  }

  return (
    <>
      <Dialog open={open} onOpenChange={change} closeOnRouteChange={false}>
        <DialogContent
          key={generation}
          data-command-palette
          anchor="top"
          size="palette"
          showCloseButton={false}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (closeAction.current?.generation !== generation) {
              restoreFocus(generation);
              return;
            }
            const { run } = closeAction.current;
            closeAction.current = undefined;
            if (!ownsFocus(generation) || !run) return;
            if (run()) forgetFocus(generation);
            else restoreFocus(generation);
          }}
          onEscapeKeyDown={(event) => {
            if (isComposingKey(event)) event.preventDefault();
          }}
          className="gap-0 overflow-hidden p-0"
        >
          <DialogHeader className="sr-only">
            <DialogTitle>Command palette</DialogTitle>
            <DialogDescription>Search terminals, Spaces, or commands</DialogDescription>
          </DialogHeader>
          <Command
            shouldFilter={false}
            label="Command palette"
            value={selected}
            onValueChange={setSelected}
            onKeyDown={splitSelected}
            onKeyDownCapture={(event) => {
              if (event.key === "Enter" && !canRunShortcut(event.nativeEvent))
                event.stopPropagation();
            }}
          >
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="Search terminals, Spaces, or commands"
              aria-label="Search terminals, Spaces, or commands"
              autoFocus
              trailing={
                <span
                  data-slot="palette-scope"
                  className="flex h-5.5 flex-none items-center rounded-capsule bg-fill-regular px-2 text-caption whitespace-nowrap text-fg-muted"
                >
                  {scope}
                </span>
              }
            />
            <CommandList>
              <CommandEmpty>No results found</CommandEmpty>
              {terminalRows.length > 0 && (
                <CommandGroup heading="Terminals">
                  {terminalRows.map((row) => (
                    <CommandItem
                      key={row.id}
                      value={row.id}
                      onSelect={() => chooseTerminal(row)}
                      className="h-9 gap-2.5 px-2.5"
                    >
                      <SpaceTile name={row.tile} />
                      <span className="flex min-w-0 flex-1 items-baseline gap-2">
                        <span className="truncate font-medium">
                          <Highlighted text={row.title} query={query} />
                        </span>
                        <span className="min-w-0 truncate text-body-sm text-fg-muted">
                          {row.meta}
                        </span>
                      </span>
                      {row.status && <StatusDot status={row.status} variant="dot" />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {spaceRows.length > 0 && (
                <CommandGroup heading="Spaces">
                  {spaceRows.map((row) => (
                    <CommandItem
                      key={row.id}
                      value={row.id}
                      onSelect={() => chooseSpace(row)}
                      className="h-9 gap-2.5 px-2.5"
                    >
                      <SpaceTile name={row.name} />
                      <span className="flex min-w-0 flex-1 items-baseline gap-2">
                        <span className="truncate font-medium">
                          <Highlighted text={row.name} query={query} />
                        </span>
                        <span className="min-w-0 truncate text-body-sm text-fg-muted">
                          {row.meta}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {actionRows.length > 0 && (
                <CommandGroup heading="Commands">
                  {actionRows.map((row) => (
                    <PaletteActionItem
                      key={row.id}
                      action={row}
                      query={query}
                      onSelect={() => chooseAction(row)}
                    />
                  ))}
                </CommandGroup>
              )}
            </CommandList>
            <div className="flex h-9 items-center gap-4 border-t border-line-hair px-4 text-caption text-fg-subtle">
              <span>↑↓ Select</span>
              <span>↵ Open</span>
              {splitBeside && <span>{isApple ? "⌘↵" : "Ctrl+↵"} Open in right pane</span>}
              <span className="flex-1" />
              <Button
                type="button"
                size="small"
                variant="ghost"
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.stopPropagation();
                }}
                onClick={() => chooseShortcut("keyboard-settings")}
              >
                Keyboard shortcuts
              </Button>
              <span>esc Close</span>
            </div>
          </Command>
        </DialogContent>
      </Dialog>
      <AddPhoneDialog
        open={addingPhone !== undefined}
        onOpenChange={(next) => {
          if (next || addingPhone === undefined) return;
          setAddingPhone(undefined);
          stopAddPhone();
          requestAnimationFrame(() => restoreFocus(addingPhone));
        }}
      />
    </>
  );
}
