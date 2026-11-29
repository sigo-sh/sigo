import { Ellipsis, Maximize2, Minimize2, Type, X } from "lucide-react";
import { useState, type ReactNode } from "react";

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
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { TERMINAL_FONT_SIZE, useAppearance } from "../settings/appearance.ts";
import {
  readViewportPreference,
  removeViewportPreference,
  saveViewportPreference,
} from "../settings/viewport-preferences.ts";
import { shortcutActive, shortcutHint } from "./shortcuts.ts";

// 窗格菜单（路线文档「清场」：展开、字号、关闭从窗格文字按钮移进菜单）。同一组菜单项既是标题栏
// `⋯` 的下拉菜单，也是窗格的右键菜单。

const PANE_FONT_SIZES = Array.from(
  { length: TERMINAL_FONT_SIZE.max - TERMINAL_FONT_SIZE.min + 1 },
  (_, index) => TERMINAL_FONT_SIZE.min + index,
);

/** 字号单选里「跟随外观」的值：不存窗格字号，用外观偏好。 */
const FOLLOW_APPEARANCE = "";

function clampFontSize(size: number) {
  return Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, size));
}

/**
 * 窗格自己的字号（每格可单独调，存在本机）；`undefined` 表示跟随外观偏好里的终端字号。
 * 旧版存下的值（含默认存下的 14、被夹到 20 的更大值）当作显式选择，可在菜单里切回跟随。
 */
export function usePaneFontSize(fontKey: string) {
  const [size, setSize] = useState(() => {
    const stored = readViewportPreference(fontKey, -1);
    return stored < 0 ? undefined : clampFontSize(stored);
  });
  function change(next: number | undefined) {
    setSize(next);
    if (next === undefined) removeViewportPreference(fontKey);
    else saveViewportPreference(fontKey, next);
  }
  return [size, change] as const;
}

export interface PaneMenuProps {
  expanded: boolean;
  onToggleExpand: () => void;
  /** 窗格里有终端时才能调字号。 */
  font?: { size: number | undefined; onChange: (size: number | undefined) => void };
  /** 能关闭的窗格（终端块）才有「关闭窗格」：移出布局，终端保留运行（SIGO-197）。 */
  close?: { disabled: boolean; onClose: () => void };
  /** 「结束终端」：移出布局并结束程序（Herdr App 的 pane.close 语义）。 */
  end?: { disabled: boolean; onEnd: () => void };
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
  onToggleExpand,
  font,
  close,
  end,
}: PaneMenuProps & { parts: typeof DROPDOWN | typeof CONTEXT }) {
  const appearance = useAppearance();
  const desktop = useDesktopBridge();
  const { Item, Sub, SubTrigger, SubContent, RadioGroup, RadioItem, Separator, Shortcut } = parts;
  return (
    <>
      <Item onSelect={onToggleExpand}>
        {expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
        {expanded ? "还原窗格" : "展开窗格"}
      </Item>
      {font && (
        <Sub>
          <SubTrigger>
            <Type aria-hidden="true" />
            字号
          </SubTrigger>
          <SubContent>
            <RadioGroup
              value={font.size === undefined ? FOLLOW_APPEARANCE : String(font.size)}
              onValueChange={(value) =>
                font.onChange(value === FOLLOW_APPEARANCE ? undefined : Number(value))
              }
            >
              <RadioItem value={FOLLOW_APPEARANCE}>
                跟随外观（{appearance.terminalFontSize} px）
              </RadioItem>
              {PANE_FONT_SIZES.map((size) => (
                <RadioItem key={size} value={String(size)}>
                  {size} px
                </RadioItem>
              ))}
            </RadioGroup>
          </SubContent>
        </Sub>
      )}
      {close && (
        <>
          <Separator />
          <Item disabled={close.disabled} onSelect={close.onClose}>
            <X aria-hidden="true" />
            关闭窗格
            <span className="text-fg-subtle">（保留运行）</span>
            {shortcutActive("close-pane", Boolean(desktop)) && (
              <Shortcut>{shortcutHint("close-pane")}</Shortcut>
            )}
          </Item>
          {end && (
            <Item variant="destructive" disabled={end.disabled} onSelect={end.onEnd}>
              <X aria-hidden="true" />
              结束终端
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
        aria-label="窗格菜单"
        data-pane-menu=""
        className="grid size-6 flex-none place-items-center rounded-control border-0 bg-transparent p-0 text-fg-subtle hover:bg-fill-hover data-[state=open]:bg-fill-hover"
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
