import { sidebarActionLabel } from "@sigo/keymap";
import { Link } from "@tanstack/react-router";
import { PanelLeft, Search, Settings } from "lucide-react";
import { useState } from "react";

import { cn, Kbd } from "../../ui/index.ts";
import { AccountIcon } from "../account/account-chrome.tsx";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { AddPhoneFooterButton } from "../devices/desktop-add-phone.tsx";
import { useSettingsLink } from "../settings/use-settings-link.ts";
import { useShortcutHint } from "./shortcuts.ts";
import { useWorkbenchOverlays } from "./workbench-overlays.tsx";

// 侧栏框架（MainCards 画板 F1）：顶行的收起按钮、底栏三个入口，以及收起状态的按设备保存。
// 桌面和 Web 共用；红绿灯由系统画在侧栏顶行，Web 没有，「添加手机」也只由桌面壳传进来。

const SIDEBAR_COLLAPSED_KEY = "sigo:sidebar-collapsed";
const SIDEBAR_FOOTER_ITEM =
  "flex h-7.5 items-center gap-2 rounded-control px-2 text-body-sm text-fg-muted hover:bg-fill-hover";

function readStoredCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
  } catch {
    // 存储被禁用：本次会话按展开处理。
    return false;
  }
}

/**
 * 侧栏是否收起；切换时按设备写进 `localStorage`（`sigo:sidebar-collapsed`），刷新和重启后保持。
 * 桌面渲染器与 Web 各自有自己的 origin / 会话分区，所以同一份 key 就是「按设备」。
 */
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(readStoredCollapsed);
  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
    } catch {
      // 存不下时只是重启后回到展开，不影响本次收起。
    }
  }
  return { collapsed, toggle };
}

/** 侧栏顶行右侧的收起按钮；桌面红绿灯由系统画在同一行的左侧。 */
export function SidebarCollapseButton({ onCollapse }: { onCollapse: () => void }) {
  const desktop = useDesktopBridge();
  const hint = useShortcutHint("toggle-sidebar", Boolean(desktop));
  const label = sidebarActionLabel(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={desktop && hint ? `${label} ${hint}` : label}
      onClick={onCollapse}
      className="grid size-7 place-items-center rounded-control border-0 bg-transparent text-fg-subtle hover:bg-fill-hover"
    >
      <PanelLeft width={16} height={16} aria-hidden="true" />
    </button>
  );
}

/** 侧栏收起后出现在标签栏最左侧的展开按钮。 */
export function SidebarExpandButton({ onExpand }: { onExpand: () => void }) {
  const desktop = useDesktopBridge();
  const hint = useShortcutHint("toggle-sidebar", Boolean(desktop));
  const label = sidebarActionLabel(true);
  return (
    <button
      type="button"
      aria-label={label}
      title={desktop && hint ? `${label} ${hint}` : label}
      onClick={onExpand}
      className="grid size-7 flex-none place-items-center rounded-control border-0 bg-transparent text-fg-subtle hover:bg-fill-hover"
    >
      <PanelLeft width={16} height={16} aria-hidden="true" />
    </button>
  );
}

/** 侧栏顶行下方的「跳转到终端或 Space」：点开命令面板（MainCards 画板 F3）。 */
export function SidebarSearchButton({ onOpen }: { onOpen: () => void }) {
  const desktop = useDesktopBridge();
  const hint = useShortcutHint("command-palette", Boolean(desktop));
  return (
    <div role="toolbar" aria-label="工作台命令" className="flex-none px-2 pb-1">
      <button
        type="button"
        aria-label="跳转到终端或 Space"
        title="打开命令面板"
        data-palette-trigger=""
        aria-haspopup="dialog"
        onClick={onOpen}
        className="flex h-7.5 w-full items-center gap-2 rounded-control border border-line-hair bg-surface-card px-2 text-left text-body-sm text-fg-subtle hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
      >
        <Search aria-hidden="true" className="size-3.5 flex-none" />
        <span className="min-w-0 flex-1 truncate">跳转到终端或 Space</span>
        {desktop && hint && <Kbd>{hint}</Kbd>}
      </button>
    </div>
  );
}

/** 侧栏隐藏时仍可直接打开命令面板。 */
export function ToolbarPaletteButton() {
  const { openPalette } = useWorkbenchOverlays();
  return (
    <button
      type="button"
      data-palette-trigger=""
      aria-label="打开命令面板"
      aria-haspopup="dialog"
      onClick={() => openPalette()}
      className="grid size-7 flex-none place-items-center rounded-control border-0 bg-transparent text-fg-subtle hover:bg-fill-hover"
    >
      <Search aria-hidden="true" className="size-3.5" />
    </button>
  );
}

/** 侧栏底栏：添加手机（桌面）、账号与设备、设置。 */
export function WorkbenchFooter({
  noticeCount,
  addPhone,
}: {
  /** 未处理的设备通知（新设备待确认、等待批准的请求）数。 */
  noticeCount: number;
  /** 桌面才有「添加手机」。 */
  addPhone: boolean;
}) {
  const account = useSettingsLink("account");
  const settings = useSettingsLink();
  const accountLabel = noticeCount ? `账号与设备，${noticeCount} 条设备通知待处理` : "账号与设备";
  return (
    <div
      aria-label="底栏"
      className="flex flex-none gap-0.5 border-t border-line-hair p-2"
      data-slot="workbench-footer"
    >
      {addPhone && <AddPhoneFooterButton />}
      <Link
        {...account}
        aria-label={accountLabel}
        title="账号与设备"
        className={cn(SIDEBAR_FOOTER_ITEM, "relative", !addPhone && "flex-1")}
      >
        <AccountIcon />
        {noticeCount > 0 && (
          <span
            aria-hidden="true"
            data-slot="notice-dot"
            className="absolute top-1 right-1 size-2 rounded-full bg-status-attention"
          />
        )}
      </Link>
      <Link
        {...settings}
        aria-label="设置"
        title="设置"
        className={cn(SIDEBAR_FOOTER_ITEM, "justify-center px-0", addPhone ? "w-7.5" : "flex-1")}
      >
        <Settings width={15} height={15} aria-hidden="true" />
      </Link>
    </div>
  );
}
