import type { InboxGroup } from "@sigo/terminals/contract";
import { MoveHorizontal, Pencil, Plus, X } from "lucide-react";
import {
  use,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  SpaceTile,
  StatusDot,
  statusLabel,
} from "../../ui/index.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { returnFocus } from "./focus-return.ts";
import { selectedTabFor, usePendingChoice } from "./pending-choice.ts";
import { SceneHintsContext, type SceneHints } from "./scene-hints.ts";
import { consumeFocusKey, useShortcut, useShortcutHint } from "./shortcuts.ts";
import { useTabChosen } from "./use-workbench-selection.ts";

// MainCards 画板标签栏左半（路线文档线 G · G2）：Space 面包屑（首字母方块和名字），后面是带状态点的标签和 `+`。
// 双击名字就地重命名；标签可关闭、拖动排序或经菜单进入键盘调整。写回布局由调用方发 intent。

export interface WorkspaceTab {
  id: string;
  /** 显示名（tabLabel）。 */
  name: string;
  /** 布局里存的名字，没起名时为空；重命名框以它为初值，同 herdr-app。 */
  storedName: string;
  status: InboxGroup;
}

/** 正在重命名的对象：Space 本身，或其中一个标签。 */
type Editing = { kind: "space" } | { kind: "tab"; id: string; version: number | undefined };

function tabButton(tabId: string) {
  const selector = `[data-workspace-tab="${CSS.escape(tabId)}"]`;
  return document.querySelector<HTMLElement>(
    `${selector}:not([data-scene-role="source"] *, [data-scene-role="target"] *)`,
  );
}

/** 拖动标签时 dataTransfer 里的类型，只认本页拖出的标签。 */
const TAB_DRAG_TYPE = "application/x-sigo-tab";

export function WorkspaceTabBar({
  space,
  tabs,
  selectedTabId,
  preparingTabId,
  disabled,
  layoutVersion,
  movePreview,
  moveDisabled,
  onSelect,
  onRename,
  onClose,
  onMove,
  onStartMove,
  onNewTerminal,
}: {
  space: { name: string; target?: { environmentId: string; coreId: string; spaceId: string } };
  tabs: readonly WorkspaceTab[];
  selectedTabId: string | undefined;
  preparingTabId: string | undefined;
  /** 布局还没读到或有改动在途时，不接受新的改动。 */
  disabled: boolean;
  layoutVersion: number | undefined;
  movePreview: { from: number; index: number } | undefined;
  moveDisabled: boolean;
  onSelect: (tabId: string) => void;
  /** 不带 tabId 时重命名 Space。 */
  onRename: (target: { tabId?: string }, name: string) => void;
  onClose: (tabId: string) => void;
  onMove: (tabId: string, index: number) => void;
  onStartMove: (tabId: string) => void;
  onNewTerminal: () => void;
}) {
  // Web 上 ⌘T 留给浏览器（新开标签页），提示里不写键位。
  const hints = use(SceneHintsContext);
  const desktop = useDesktopBridge();
  const newTerminalHint = useShortcutHint("new-terminal", Boolean(desktop)) || undefined;
  const [clickedHover, setClickedHover] = useState<string>();
  // 完整交接准备中的 Tab（ADR-0025 修订）：底色在点击后的下一帧跟随它；aria-selected 仍随画面提交。
  const pending = usePendingChoice();
  const pendingTabId = pending && selectedTabFor(pending, space.target, undefined);
  const [editing, setEditing] = useState<Editing | "invalidated">();
  const [dropTarget, setDropTarget] = useState<string>();
  const activeEditing = typeof editing === "object" ? editing : undefined;
  if (
    activeEditing?.kind === "tab" &&
    (activeEditing.version !== layoutVersion || !tabs.some(({ id }) => id === activeEditing.id))
  )
    setEditing("invalidated");
  const reportInvalidated = useEffectEvent(() => {
    toast.error("布局已变化，请重新打开标签名称。");
    if (document.activeElement === document.body && selectedTabId)
      returnFocus(tabButton(selectedTabId));
  });
  useLayoutEffect(() => {
    if (editing === "invalidated") reportInvalidated();
  }, [editing]);

  function startRename(id: string) {
    if (disabled || activeEditing || !tabs.some((tab) => tab.id === id)) return false;
    setEditing({ kind: "tab", id, version: layoutVersion });
  }

  useShortcut(
    "rename-tab",
    () => {
      if (!selectedTabId) return false;
      return startRename(selectedTabId);
    },
    {
      available: !disabled && !activeEditing && !!selectedTabId,
      target: JSON.stringify([space.target, selectedTabId, layoutVersion]),
    },
  );
  useShortcut(
    "close-tab",
    () => {
      if (!selectedTabId) return false;
      onClose(selectedTabId);
    },
    { available: !disabled && !!selectedTabId },
  );

  function finishEditing(tabId: string | undefined, restore: boolean) {
    setEditing(undefined);
    if (restore && tabId)
      requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          tabButton(tabId)?.focus({ preventScroll: true });
      });
  }

  function rename(target: { tabId?: string }, current: string, name: string, restore: boolean) {
    finishEditing(target.tabId, restore);
    const next = name.trim();
    // 清空名称表示恢复自动命名（SIGO-197）：仍然写回空名，而不是当作没改。
    if (next !== current) onRename(target, next);
  }

  const displayTabs = [...tabs];
  if (movePreview) {
    const [item] = displayTabs.splice(movePreview.from, 1);
    if (item) displayTabs.splice(movePreview.index, 0, item);
  }

  function drop(event: DragEvent, index: number) {
    const tabId = event.dataTransfer.getData(TAB_DRAG_TYPE);
    setDropTarget(undefined);
    if (!tabId || disabled) return;
    event.preventDefault();
    const from = tabs.findIndex(({ id }) => id === tabId);
    if (from >= 0 && from !== index) onMove(tabId, index);
  }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <span
            data-slot="space-breadcrumb"
            className="flex flex-none items-center gap-2 pr-2 pl-1 font-medium text-fg"
          >
            <SpaceTile name={space.name} />
            {activeEditing?.kind === "space" ? (
              <RenameField
                label="Space 名称"
                value={space.name}
                onDone={(name, restore) => rename({}, space.name, name, restore)}
                onCancel={() => setEditing(undefined)}
              />
            ) : (
              <span
                title="双击重命名 Space"
                onDoubleClick={() => !disabled && setEditing({ kind: "space" })}
              >
                {space.name}
              </span>
            )}
            <span aria-hidden="true" className="font-normal text-fg-subtle">
              /
            </span>
          </span>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem disabled={disabled} onSelect={() => setEditing({ kind: "space" })}>
            <Pencil aria-hidden="true" />
            重命名 Space
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <div
        role="tablist"
        aria-label="标签"
        className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
      >
        {displayTabs.map((tab, index) =>
          activeEditing?.kind === "tab" && activeEditing.id === tab.id ? (
            <RenameField
              key={tab.id}
              label="标签名称"
              value={tab.storedName}
              onDone={(name, restore) => rename({ tabId: tab.id }, tab.storedName, name, restore)}
              onCancel={(restore) => finishEditing(tab.id, restore)}
            />
          ) : (
            <TabMenu
              key={tab.id}
              disabled={disabled}
              moveDisabled={moveDisabled}
              onRename={() => startRename(tab.id)}
              onStartMove={() => onStartMove(tab.id)}
              onClose={() => onClose(tab.id)}
            >
              <WorkspaceTabButton
                tab={tab}
                space={space.target}
                hint={
                  space.target &&
                  hints?.entry({ kind: "workspace", ...space.target, tabId: tab.id })
                }
                committed={tab.id === selectedTabId}
                pendingTabId={pendingTabId}
                preparing={tab.id === preparingTabId}
                clickedHover={tab.id === clickedHover}
                dropTarget={dropTarget === tab.id}
                draggable={!disabled}
                onClick={(event) => {
                  // 原生过渡捕获旧根时会撤销 :hover；鼠标发起的请求保留当时的底色直至发布。
                  setClickedHover(
                    event.detail && event.currentTarget.matches(":hover") ? tab.id : undefined,
                  );
                  onSelect(tab.id);
                }}
                onDoubleClick={() => startRename(tab.id)}
                onAuxClose={() => {
                  if (!disabled) onClose(tab.id);
                }}
                onDragOverTab={() => setDropTarget(tab.id)}
                onDragDone={() => setDropTarget(undefined)}
                onDrop={(event) => drop(event, index)}
              />
            </TabMenu>
          ),
        )}
        {/* `+` 打开新建终端弹窗（ADR-0008），默认放新标签。 */}
        <button
          type="button"
          aria-label="新建终端"
          title={newTerminalHint ? `新建终端 ${newTerminalHint}` : "新建终端"}
          disabled={disabled}
          onClick={onNewTerminal}
          className="grid size-7 flex-none cursor-pointer place-items-center rounded-control border-0 bg-transparent text-fg-subtle hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-50"
        >
          <Plus aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    </>
  );
}

/**
 * 一个标签按钮。选中底色只订阅自己（SIGO-290）：本地呈现就地切换时由窗口的选中态 store 决定，换标签只重渲染
 * 新旧两个按钮；完整交接准备中时跟随准备中的标签；其余按已提交的选中。
 * 外层 `ContextMenuTrigger asChild` 经 Slot 注入的 ref 与指针、右键处理照样落到 button 上（`trigger`）。
 */
function WorkspaceTabButton({
  tab,
  space,
  hint,
  committed,
  pendingTabId,
  preparing,
  clickedHover,
  dropTarget,
  draggable,
  onClick,
  onDoubleClick,
  onAuxClose,
  onDragOverTab,
  onDragDone,
  onDrop,
  ...trigger
}: Omit<ComponentProps<"button">, "onClick" | "onDoubleClick" | "onDrop" | "draggable"> & {
  tab: WorkspaceTab;
  space: { environmentId: string; coreId: string; spaceId: string } | undefined;
  hint: ReturnType<SceneHints["entry"]> | undefined;
  committed: boolean;
  /** 完整交接准备中的标签（只在同一 Space 内换标签时有）。 */
  pendingTabId: string | undefined;
  preparing: boolean;
  clickedHover: boolean;
  dropTarget: boolean;
  draggable: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  onDoubleClick: () => void;
  onAuxClose: () => void;
  onDragOverTab: () => void;
  onDragDone: () => void;
  onDrop: (event: DragEvent) => void;
}) {
  const chosen = useTabChosen(space, tab.id, committed);
  const selected = pendingTabId === undefined ? chosen : pendingTabId === tab.id;
  return (
    <button
      {...trigger}
      type="button"
      role="tab"
      data-workspace-tab={tab.id}
      {...hint}
      aria-selected={committed}
      data-selected={selected || undefined}
      data-status={tab.status}
      data-scene-hover={(!selected && preparing && clickedHover) || undefined}
      data-drop-target={dropTarget || undefined}
      title={`${tab.name} · ${statusLabel(tab.status)}`}
      draggable={draggable}
      className="flex h-7.5 max-w-55 flex-none cursor-pointer items-center gap-2 rounded-control border border-transparent bg-transparent px-3 text-fg-subtle hover:bg-fill-hover data-drop-target:border-line-hair data-scene-hover:bg-fill-hover data-selected:border-line-hair data-selected:bg-surface-card data-selected:text-fg"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      // 中键按下时浏览器会进入自动滚动，先拦下；松开（auxclick）时关闭标签。
      onMouseDown={(event) => event.button === 1 && event.preventDefault()}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        onAuxClose();
      }}
      onDragStart={(event) => {
        event.dataTransfer.setData(TAB_DRAG_TYPE, tab.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(TAB_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        onDragOverTab();
      }}
      onDragLeave={onDragDone}
      onDragEnd={onDragDone}
      onDrop={onDrop}
    >
      <StatusDot status={tab.status} variant="dot" />
      <span className="truncate font-medium">{tab.name}</span>
    </button>
  );
}

function TabMenu({
  disabled,
  moveDisabled,
  onRename,
  onStartMove,
  onClose,
  children,
}: {
  disabled: boolean;
  moveDisabled: boolean;
  onRename: () => void;
  onStartMove: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem disabled={disabled} onSelect={onRename}>
          <Pencil aria-hidden="true" />
          重命名标签
        </ContextMenuItem>
        <ContextMenuItem disabled={moveDisabled} onSelect={onStartMove}>
          <MoveHorizontal aria-hidden="true" />
          移动标签
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" disabled={disabled} onSelect={onClose}>
          <X aria-hidden="true" />
          关闭标签（保留运行）
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** 就地改名：回车或失焦提交，Esc 放弃；输入法组字中的回车不提交。 */
function RenameField({
  label,
  value,
  onDone,
  onCancel,
}: {
  label: string;
  value: string;
  onDone: (name: string, restore: boolean) => void;
  onCancel: (restore: boolean) => void;
}) {
  // 回车提交后输入框随即卸下，浏览器还会补发一次 blur；只认第一次结束。
  const settled = useRef(false);
  const composing = useRef(false);
  function finish(apply: boolean, name: string, restore: boolean) {
    if (settled.current) return;
    settled.current = true;
    if (apply) onDone(name, restore);
    else onCancel(restore);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing.current || (event.key !== "Enter" && event.key !== "Escape")) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!consumeFocusKey(event.nativeEvent)) return;
    event.stopPropagation();
    finish(event.key === "Enter", event.currentTarget.value, true);
  }
  return (
    <input
      aria-label={label}
      defaultValue={value}
      maxLength={100}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={onKeyDown}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onBlur={(event) => finish(!composing.current, event.currentTarget.value, false)}
      className="h-7 w-40 flex-none rounded-control border border-line-well-focus bg-fill-regular px-2 font-medium text-fg outline-none"
    />
  );
}
