import { SHORTCUT_ACTIONS } from "@sigo/keymap";
import {
  Ellipsis,
  Maximize2,
  Minimize2,
  Move,
  SquareSplitHorizontal,
  SquareSplitVertical,
  Type,
  X,
} from "lucide-react";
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

// Pane menu (roadmap cleanup: zoom, font size, and close moved from inline text buttons into the menu).
// The same menu items serve both the title-bar `...` dropdown and the pane context menu.

const PANE_FONT_SIZES = Array.from(
  { length: TERMINAL_FONT_SIZE.max - TERMINAL_FONT_SIZE.min + 1 },
  (_, index) => TERMINAL_FONT_SIZE.min + index,
);

/** "Follow appearance" radio option value for pane font size: does not store an override and uses appearance preferences. */
const FOLLOW_APPEARANCE = "";

export interface PaneMenuProps {
  expanded: boolean;
  zoomDisabled: boolean;
  onToggleExpand: () => void;
  /** Split this pane horizontally or vertically (moved from top bar into the pane menu per decision 0055). */
  split?: { disabled: boolean; onSplit: (direction: "right" | "down") => void };
  resize?: { disabled: boolean; onStart: () => void };
  /** Font size is adjustable only when the pane contains a terminal. */
  font?: PaneFontSize;
  /** Closable panes (terminal blocks) include "Close pane": removes from layout while keeping the terminal running (SIGO-197). */
  close?: { disabled: boolean; onClose: () => void };
  /** "End terminal": removes from layout and terminates the process (Herdr App's pane.close semantics). */
  end?: { disabled: boolean; onEnd: () => void };
  /** Main view switcher (ADR-0028): `Terminal | Chat` moved from the title bar into the menu to keep the title bar single-line like Herdr App. */
  view?: PaneMenuView;
}

export interface PaneMenuView {
  current: "terminal" | "chat";
  /** When no chat history exists, "Chat" is disabled with the reason shown beside the option (ADR-0012: disable with reason, do not hide). */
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
  split,
  resize,
  font,
  close,
  end,
  view,
}: PaneMenuProps & { parts: typeof DROPDOWN | typeof CONTEXT }) {
  const { labels } = useShortcutConfiguration();
  const closeHint = labels("close-pane")[0];
  const zoomHint = labels("toggle-pane-zoom")[0];
  const splitRightHint = labels("split-right")[0];
  const splitDownHint = labels("split-down")[0];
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
      {split && (
        <>
          <Item disabled={split.disabled} onSelect={() => split.onSplit("right")}>
            <SquareSplitHorizontal aria-hidden="true" />
            Split right
            {splitRightHint && <Shortcut aria-hidden="true">{splitRightHint}</Shortcut>}
          </Item>
          <Item disabled={split.disabled} onSelect={() => split.onSplit("down")}>
            <SquareSplitVertical aria-hidden="true" />
            Split down
            {splitDownHint && <Shortcut aria-hidden="true">{splitDownHint}</Shortcut>}
          </Item>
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
 * When the menu closes, Radix returns focus to `...`. If the user already clicked elsewhere
 * (another pane's terminal) during the close animation, keep focus there instead of stealing it
 * back; return focus to `...` only after keyboard selection (when focus drops to body on unmount).
 */
function keepFocusElsewhere(event: Event) {
  const active = document.activeElement;
  if (active && active !== document.body) event.preventDefault();
}

/** The `...` menu button on the right side of the pane title bar. */
export function PaneMenuButton(props: PaneMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Pane menu"
        data-pane-menu=""
        className="grid size-6 flex-none place-items-center rounded-capsule border-0 bg-transparent p-0 text-fg-subtle hover:bg-fill-hover data-[state=open]:bg-fill-hover"
      >
        <Ellipsis data-chrome-paint="" className="size-3.5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={keepFocusElsewhere}>
        <PaneMenuItems parts={DROPDOWN} {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Opens the same menu items on right-click anywhere inside the pane. */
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
