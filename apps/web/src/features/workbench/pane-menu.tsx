import { SHORTCUT_ACTIONS } from "@sigo/keymap";
import { Ellipsis, Maximize2, Minimize2, Move, Type, X } from "lucide-react";
import type { ReactNode } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../ui/index.ts";
import { TERMINAL_FONT_SIZE } from "../settings/appearance.ts";
import { useShortcutConfiguration } from "./shortcuts.ts";
import type { PaneFontSize } from "./use-pane-font-size.ts";

// 窗格菜单（路线文档「清场」：展开、字号、关闭从窗格文字按钮移进菜单）。同一组菜单项既是标题栏
// `⋯` 的下拉菜单，也是窗格的右键菜单。

const PANE_FONT_SIZES = Array.from(
  { length: TERMINAL_FONT_SIZE.max - TERMINAL_FONT_SIZE.min + 1 },
  (_, index) => TERMINAL_FONT_SIZE.min + index,
);

/** 字号单选里「跟随外观」的值：不存窗格字号，用外观偏好。 */
const FOLLOW_APPEARANCE = "";

export interface PaneMenuProps {
  expanded: boolean;
  zoomDisabled: boolean;
  onToggleExpand: () => void;
  resize?: { disabled: boolean; onStart: () => void };
  /** 窗格里有终端时才能调字号。 */
  font?: PaneFontSize;
  /** 能关闭的窗格（终端块）才有「关闭窗格」：移出布局，终端保留运行（SIGO-197）。 */
  close?: { disabled: boolean; onClose: () => void };
  /** 「结束终端」：移出布局并结束程序（Herdr App 的 pane.close 语义）。 */
  end?: { disabled: boolean; onEnd: () => void };
  /** 主体视图（决策 0028）：`终端 | 对话` 从标题栏收进菜单，和 Herdr App 一样标题栏只留一行。 */
  view?: PaneMenuView;
}

export interface PaneMenuView {
  current: "terminal" | "chat";
  /** 没有对话记录时「对话」置灰，原因写在选项后面（ADR-0012「置灰写原因，不隐藏」）。 */
  chatAvailable: boolean;
  reason: string;
  onView: (view: "terminal" | "chat") => void;
}

const DROPDOWN = {
  Item: DropdownMenuItem,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
  Separator: DropdownMenuSeparator,
  Shortcut: DropdownMenuShortcut,
};

const CONTEXT = {
  Item: ContextMenuItem,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem,
  Separator: ContextMenuSeparator,
  Shortcut: ContextMenuShortcut,
};

function PaneMenuItems({
  parts,
  expanded,
  zoomDisabled,
  onToggleExpand,
  resize,
  font,
  close,
  end,
  view,
}: PaneMenuProps & { parts: typeof DROPDOWN | typeof CONTEXT }) {
  const { labels } = useShortcutConfiguration();
  const closeHint = labels("close-pane")[0];
  const zoomHint = labels("toggle-pane-zoom")[0];
  const increaseHint = labels("font-increase").join(" / ");
  const decreaseHint = labels("font-decrease").join(" / ");
  const resetHint = labels("font-reset").join(" / ");
  const { Item, Sub, SubTrigger, SubContent, RadioGroup, RadioItem, Separator, Shortcut } = parts;
  return (
    <>
      {view && (
        <>
          <RadioGroup
            aria-label="View"
            value={view.current}
            onValueChange={(value) => view.onView(value === "chat" ? "chat" : "terminal")}
          >
            <RadioItem value="terminal">Terminal</RadioItem>
            <RadioItem value="chat" disabled={!view.chatAvailable}>
              Chat
              {!view.chatAvailable && <span className="text-fg-subtle"> ({view.reason})</span>}
            </RadioItem>
          </RadioGroup>
          <Separator />
        </>
      )}
      <Item disabled={zoomDisabled} onSelect={onToggleExpand}>
        {expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
        {expanded ? "Restore split" : "Zoom pane"}
        {zoomHint && <Shortcut aria-hidden="true">{zoomHint}</Shortcut>}
      </Item>
      {resize && (
        <Item disabled={resize.disabled} onSelect={resize.onStart}>
          <Move aria-hidden="true" />
          Resize pane
        </Item>
      )}
      {font && (
        <Sub>
          <SubTrigger>
            <Type aria-hidden="true" />
            Font size
          </SubTrigger>
          <SubContent>
            <RadioGroup
              value={font.size === undefined ? FOLLOW_APPEARANCE : String(font.size)}
              onValueChange={(value) =>
                font.change(value === FOLLOW_APPEARANCE ? undefined : Number(value))
              }
            >
              <RadioItem value={FOLLOW_APPEARANCE}>
                Follow appearance ({font.defaultSize} px)
                {resetHint && <Shortcut aria-hidden="true">{resetHint}</Shortcut>}
              </RadioItem>
              {PANE_FONT_SIZES.map((size) => (
                <RadioItem key={size} value={String(size)}>
                  {size} px
                </RadioItem>
              ))}
            </RadioGroup>
            <Separator />
            <Item disabled={!font.canIncrease} onSelect={font.increase}>
              {SHORTCUT_ACTIONS["font-increase"][0]}
              {increaseHint && <Shortcut aria-hidden="true">{increaseHint}</Shortcut>}
            </Item>
            <Item disabled={!font.canDecrease} onSelect={font.decrease}>
              {SHORTCUT_ACTIONS["font-decrease"][0]}
              {decreaseHint && <Shortcut aria-hidden="true">{decreaseHint}</Shortcut>}
            </Item>
          </SubContent>
        </Sub>
      )}
      {close && (
        <>
          <Separator />
          <Item disabled={close.disabled} onSelect={close.onClose}>
            <X aria-hidden="true" />
            Close pane <span className="text-fg-subtle">(keep running)</span>
            {closeHint && <Shortcut>{closeHint}</Shortcut>}
          </Item>
          {end && (
            <Item variant="destructive" disabled={end.disabled} onSelect={end.onEnd}>
              <X aria-hidden="true" />
              End terminal
            </Item>
          )}
        </>
      )}
    </>
  );
}

/**
 * 菜单收起时 Radix 把焦点还给 `⋯`。用户在菜单收起的动画里已经点到别处（另一个窗格的终端）时，
 * 焦点留在那里，不抢回来；用键盘选完菜单项（焦点随菜单一起卸下、落在 body）才还给 `⋯`。
 */
function keepFocusElsewhere(event: Event) {
  const active = document.activeElement;
  if (active && active !== document.body) event.preventDefault();
}

/** 窗格标题栏右侧的 `⋯`。 */
export function PaneMenuButton(props: PaneMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Pane menu"
        data-pane-menu=""
        className="grid size-6 flex-none place-items-center rounded-capsule border-0 bg-transparent p-0 text-fg-subtle hover:bg-fill-hover data-[state=open]:bg-fill-hover"
      >
        <Ellipsis className="size-3.5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={keepFocusElsewhere}>
        <PaneMenuItems parts={DROPDOWN} {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 在窗格任意处右键打开同一组菜单项。 */
export function PaneContextMenu({ children, ...props }: PaneMenuProps & { children: ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <PaneMenuItems parts={CONTEXT} {...props} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
