import type { InboxGroup } from "@sigo/terminals/contract";
import { ArrowLeft, ArrowRight, Pencil, Plus, X } from "lucide-react";
import { useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";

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
import { isComposingKey, useShortcut, useShortcutHint } from "./shortcuts.ts";

// MainCards 画板标签栏左半（路线文档线 G · G2）：Space 面包屑（首字母方块和名字），后面是带状态点的标签和 `+`。
// 双击名字就地重命名；标签中键或右键菜单关闭，可拖动或经菜单左右移动排序。写回布局由调用方发 intent。

export interface WorkspaceTab {
  id: string;
  name: string;
  status: InboxGroup;
}

/** 正在重命名的对象：Space 本身，或其中一个标签。 */
type Editing = { kind: "space" } | { kind: "tab"; id: string };

/** 拖动标签时 dataTransfer 里的类型，只认本页拖出的标签。 */
const TAB_DRAG_TYPE = "application/x-sigo-tab";

export function WorkspaceTabBar({
  space,
  tabs,
  selectedTabId,
  preparingTabId,
  disabled,
  onSelect,
  onRename,
  onClose,
  onMove,
  onNewTerminal,
}: {
  space: { name: string; target: string };
  tabs: readonly WorkspaceTab[];
  selectedTabId: string | undefined;
  preparingTabId: string | undefined;
  /** 布局还没读到或有改动在途时，不接受新的改动。 */
  disabled: boolean;
  onSelect: (tabId: string) => void;
  /** 不带 tabId 时重命名 Space。 */
  onRename: (target: { tabId?: string }, name: string) => void;
  onClose: (tabId: string) => void;
  onMove: (tabId: string, index: number) => void;
  onNewTerminal: () => void;
}) {
  // Web 上 ⌘T 留给浏览器（新开标签页），提示里不写键位。
  const desktop = useDesktopBridge();
  const newTerminalHint = useShortcutHint("new-terminal", Boolean(desktop)) || undefined;
  const [clickedHover, setClickedHover] = useState<string>();
  const [editing, setEditing] = useState<Editing>();
  const [dropTarget, setDropTarget] = useState<string>();

  useShortcut(
    "rename-tab",
    () => {
      if (!selectedTabId) return false;
      setEditing({ kind: "tab", id: selectedTabId });
    },
    {
      available: !disabled && !!selectedTabId,
      target: JSON.stringify([space.target, selectedTabId]),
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

  function rename(target: { tabId?: string }, current: string, name: string) {
    setEditing(undefined);
    const next = name.trim();
    // 清空名称表示恢复自动命名（SIGO-197）：仍然写回空名，而不是当作没改。
    if (next !== current) onRename(target, next);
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
            {editing?.kind === "space" ? (
              <RenameField
                label="Space 名称"
                value={space.name}
                onDone={(name) => rename({}, space.name, name)}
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
        {tabs.map((tab, index) =>
          editing?.kind === "tab" && editing.id === tab.id ? (
            <RenameField
              key={tab.id}
              label="标签名称"
              value={tab.name}
              onDone={(name) => rename({ tabId: tab.id }, tab.name, name)}
              onCancel={() => setEditing(undefined)}
            />
          ) : (
            <TabMenu
              key={tab.id}
              disabled={disabled}
              first={index === 0}
              last={index === tabs.length - 1}
              onRename={() => setEditing({ kind: "tab", id: tab.id })}
              onMoveLeft={() => onMove(tab.id, index - 1)}
              onMoveRight={() => onMove(tab.id, index + 1)}
              onClose={() => onClose(tab.id)}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === selectedTabId}
                data-status={tab.status}
                data-scene-hover={
                  (tab.id === preparingTabId && tab.id === clickedHover) || undefined
                }
                data-drop-target={dropTarget === tab.id || undefined}
                title={`${tab.name} · ${statusLabel(tab.status)}`}
                draggable={!disabled}
                className="flex h-7.5 max-w-55 flex-none cursor-pointer items-center gap-2 rounded-control border border-transparent bg-transparent px-3 text-fg-subtle hover:bg-fill-hover aria-selected:border-line-hair aria-selected:bg-surface-card aria-selected:text-fg data-drop-target:border-line-hair data-scene-hover:bg-fill-hover"
                onClick={(event) => {
                  // 原生过渡捕获旧根时会撤销 :hover；鼠标发起的请求保留当时的底色直至发布。
                  setClickedHover(
                    event.detail && event.currentTarget.matches(":hover") ? tab.id : undefined,
                  );
                  onSelect(tab.id);
                }}
                onDoubleClick={() => !disabled && setEditing({ kind: "tab", id: tab.id })}
                // 中键按下时浏览器会进入自动滚动，先拦下；松开（auxclick）时关闭标签。
                onMouseDown={(event) => event.button === 1 && event.preventDefault()}
                onAuxClick={(event) => {
                  if (event.button !== 1 || disabled) return;
                  event.preventDefault();
                  onClose(tab.id);
                }}
                onDragStart={(event) => {
                  event.dataTransfer.setData(TAB_DRAG_TYPE, tab.id);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes(TAB_DRAG_TYPE)) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setDropTarget(tab.id);
                }}
                onDragLeave={() => setDropTarget(undefined)}
                onDragEnd={() => setDropTarget(undefined)}
                onDrop={(event) => drop(event, index)}
              >
                <StatusDot status={tab.status} variant="dot" />
                <span className="truncate font-medium">{tab.name}</span>
              </button>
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

function TabMenu({
  disabled,
  first,
  last,
  onRename,
  onMoveLeft,
  onMoveRight,
  onClose,
  children,
}: {
  disabled: boolean;
  first: boolean;
  last: boolean;
  onRename: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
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
        <ContextMenuItem disabled={disabled || first} onSelect={onMoveLeft}>
          <ArrowLeft aria-hidden="true" />
          向左移动
        </ContextMenuItem>
        <ContextMenuItem disabled={disabled || last} onSelect={onMoveRight}>
          <ArrowRight aria-hidden="true" />
          向右移动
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
  onDone: (name: string) => void;
  onCancel: () => void;
}) {
  // 回车提交后输入框随即卸下，浏览器还会补发一次 blur；只认第一次结束。
  const settled = useRef(false);
  function finish(apply: boolean, name: string) {
    if (settled.current) return;
    settled.current = true;
    if (apply) onDone(name);
    else onCancel();
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (isComposingKey(event.nativeEvent)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true, event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false, "");
    }
  }
  return (
    <input
      aria-label={label}
      defaultValue={value}
      maxLength={100}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={onKeyDown}
      onBlur={(event) => finish(true, event.currentTarget.value)}
      className="h-7 w-40 flex-none rounded-control border border-line-well-focus bg-fill-regular px-2 font-medium text-fg outline-none"
    />
  );
}
