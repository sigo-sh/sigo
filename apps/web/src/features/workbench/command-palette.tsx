import type { InboxEntry } from "@sigo/terminals/contract";
import { useQueries } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Plus, Settings as SettingsIcon, Smartphone, SquareTerminal } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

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
  toast,
} from "../../ui/index.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { useStopAddPhone } from "../devices/add-phone.ts";
import { AddPhoneDialog } from "../devices/desktop-add-phone.tsx";
import { computerClient } from "../environment/environment-api.ts";
import { useSettingsLink } from "../settings/use-settings-link.ts";
import {
  actionPaletteRows,
  filterPaletteRows,
  highlightMatch,
  newSpaceTarget,
  spacePaletteRows,
  terminalPaletteRows,
  type PaletteAction,
  type PaletteActionId,
  type PaletteSpace,
  type PaletteTerminal,
} from "./command-palette.ts";
import { computerSpaces } from "./computer-spaces.ts";
import type { Computer } from "./computers.ts";
import { useCreateSpace, creationIdFor } from "./create-space.ts";
import { focusedTerminalCwd, useFocusedTerminal } from "./focused-terminal.ts";
import { layoutQuery } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { useSplitBeside } from "./pane-requests.ts";
import {
  isApple,
  runShortcut,
  shortcutActive,
  shortcutHint,
  useShortcutHandled,
} from "./shortcuts.ts";
import { useOpenScene } from "./use-open-scene.ts";
import { useWorkbench } from "./workbench-context.ts";

// ⌘K 命令面板（MainCards 画板 F3 / DeskPalette）：侧栏搜索框和 ⌘K 共用。
// 搜当前可见电脑上的终端（Inbox 条目加普通 live 终端）、Space，以及新建终端、新建 Space、设置、添加手机这些动作。
// 「可见电脑」跟随侧栏的「全部电脑」筛选（SIGO-112），输入框右侧的标签写出当前范围。
// 新建终端和 ⌘T 是同一个动作：交给主区打开 DeskNewTerminal 弹窗；没有接上 ⌘T 处理器时不列。
// 对终端行按 ⌘↵（Windows / Linux 上 Ctrl+↵）在主区焦点窗格右侧打开它（split-pane），只限主区那个 core 的终端。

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

/** ⌘↵ / Ctrl+↵；输入法组字时的回车不算。 */
function isSplitEnter(event: KeyboardEvent) {
  return (
    event.key === "Enter" &&
    (isApple ? event.metaKey : event.ctrlKey) &&
    !event.nativeEvent.isComposing
  );
}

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
    <span className="grid size-4.5 flex-none place-items-center rounded-mark bg-fill-regular text-fg-muted">
      <Icon aria-hidden="true" className="size-3.5" />
    </span>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  computers,
  scope,
  filtered,
  entries,
  spaceNames = EMPTY_SPACE_NAMES,
  selectedSpace,
  addPhone,
  onDismiss,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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
  /** 桌面才有「添加手机」。 */
  addPhone: boolean;
  /**
   * 把焦点还给打开面板前的元素：用户关掉面板（Esc、点外面）时，以及从面板打开的新建 Space、添加手机被取消时。
   * 选了终端或 Space 不调用，焦点跟随新页面。
   */
  onDismiss?: () => void;
}) {
  const [query, setQuery] = useState("");
  // cmdk 当前选中的行；⌘↵ 作用于它。
  const [selected, setSelected] = useState("");
  // 面板关上（不论从哪里关的，包括再按一次 ⌘K）就清空查询，下次打开从头搜。每次打开换一代内容：
  // 关上后 200ms 退场动画内再打开（例如从面板开的弹窗马上 Esc、再按 ⌘K），Radix Presence 会复用
  // 还在退场的旧节点；FocusScope 只在挂载时自动聚焦（依赖里没有 open），输入框就拿不到焦点。
  // 换 key 让每次打开都是新挂载的内容，旧节点直接卸下。
  const [wasOpen, setWasOpen] = useState(open);
  const [generation, setGeneration] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setGeneration(generation + 1);
    else setQuery("");
  }
  const [addingPhone, setAddingPhone] = useState(false);
  const createSpace = useCreateSpace();
  // 连点两下只发一次：mutation 的 isPending 要等下一次渲染。
  const creating = useRef(false);
  // 同一次手势的 id 保留到成功：响应丢失后用户再点「＋」复用同一个 id，不会建第二个 Space/终端。
  const pendingId = useRef<string | undefined>(undefined);
  const workbench = useWorkbench();
  const navigate = useNavigate();
  const openScene = useOpenScene();
  const settings = useSettingsLink();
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
  const spaces = perComputer.flatMap(({ spaces: rows }) => rows);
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
  const canCreateTerminal = useShortcutHandled("new-terminal");
  // Web 上 ⌘, 留给浏览器，动作行也不写这个键位。
  const desktop = Boolean(useDesktopBridge());
  const settingsHint = shortcutActive("settings", desktop) ? shortcutHint("settings") : undefined;
  const actions = actionPaletteRows({
    canCreateTerminal: canCreateTerminal && spaces.length > 0,
    newTerminalHint: shortcutActive("new-terminal", desktop)
      ? shortcutHint("new-terminal")
      : undefined,
    canCreateSpace: Boolean(spaceHome),
    addPhone,
    settingsHint,
  });
  const terminalRows = filterPaletteRows(terminals, query);
  const spaceRows = filterPaletteRows(
    perComputer.flatMap(({ directory, name, spaces: rows }) =>
      spacePaletteRows(rows, name, directory.environmentId),
    ),
    query,
  );
  const actionRows = filterPaletteRows(actions, query);

  function change(next: boolean) {
    onOpenChange(next);
    if (!next) onDismiss?.();
  }

  /** 选了结果就离开面板：焦点跟随新页面或新对话框，不还回打开前的元素。 */
  function close() {
    onOpenChange(false);
  }

  /** ⌘↵：选中的是主区那个 core 的终端时，在焦点窗格右侧打开；其他行照常由 ↵ 处理。 */
  function splitSelected(event: KeyboardEvent<HTMLDivElement>) {
    if (!isSplitEnter(event) || !splitBeside) return;
    const row = terminalRows.find(({ id }) => id === selected);
    if (
      !row ||
      row.reference.environmentId !== splitBeside.environmentId ||
      row.reference.coreId !== splitBeside.coreId
    )
      return;
    event.preventDefault();
    close();
    splitBeside.split(row.reference.address);
  }

  function chooseTerminal(row: PaletteTerminal) {
    close();
    openScene({ kind: "terminal", reference: row.reference });
  }

  function chooseSpace(row: PaletteSpace) {
    close();
    openScene({
      kind: "workspace",
      environmentId: row.environmentId,
      coreId: row.coreId,
      spaceId: row.spaceId,
    });
  }

  /** 一步新建（SIGO-197）：直接建 Space、首个标签和 shell；目标机上焦点终端的 cwd 作为启动目录。 */
  function createSpaceNow() {
    if (!spaceHome || creating.current) return;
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
          openScene({
            kind: "workspace",
            environmentId,
            coreId: created.coreId,
            spaceId: created.spaceId,
            ...(created.tabId && { tabId: created.tabId }),
            ...(created.paneId && { paneId: created.paneId }),
          });
        },
        onError: () => toast.error("没有建成 Space，请重试。"),
        onSettled: () => {
          creating.current = false;
        },
      },
    );
  }

  function chooseAction(row: PaletteAction) {
    close();
    if (row.id === "settings") {
      void navigate(settings);
      return;
    }
    if (row.id === "new-space") {
      createSpaceNow();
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
          key={generation}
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
          <Command
            shouldFilter={false}
            label="命令面板"
            value={selected}
            onValueChange={setSelected}
            onKeyDown={splitSelected}
          >
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="搜索终端、Space 或命令"
              aria-label="搜索终端、Space 或命令"
              autoFocus
              trailing={
                <span
                  data-slot="palette-scope"
                  className="flex h-5.5 flex-none items-center rounded-full bg-fill-regular px-2 text-caption whitespace-nowrap text-fg-muted"
                >
                  {scope}
                </span>
              }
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
                        <span className="truncate font-medium">
                          <Highlighted text={row.title} query={query} />
                        </span>
                        <span className="min-w-0 truncate text-body-sm text-fg-subtle">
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
                        <span className="truncate font-medium">
                          <Highlighted text={row.name} query={query} />
                        </span>
                        <span className="min-w-0 truncate text-body-sm text-fg-subtle">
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
                        <span className="truncate font-medium">
                          <Highlighted text={row.label} query={query} />
                        </span>
                      </span>
                      {row.hint && <CommandShortcut>{row.hint}</CommandShortcut>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
            <div className="flex h-9 items-center gap-4 border-t border-line-hair px-4 text-caption text-fg-subtle">
              <span>↑↓ 选择</span>
              <span>↵ 打开</span>
              {splitBeside && <span>{isApple ? "⌘↵" : "Ctrl+↵"} 在右侧窗格打开</span>}
              <span className="flex-1" />
              <span>esc 关闭</span>
            </div>
          </Command>
        </DialogContent>
      </Dialog>
      <AddPhoneDialog
        open={addingPhone}
        onOpenChange={(next) => {
          setAddingPhone(next);
          if (next) return;
          stopAddPhone();
          onDismiss?.();
        }}
      />
    </>
  );
}
