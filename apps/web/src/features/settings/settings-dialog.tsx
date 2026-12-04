import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useId, useRef } from "react";

import { Button, cn, Dialog, DialogClose, DialogContent, DialogTitle } from "../../ui/index.ts";
import { DesktopDevices } from "../devices/desktop-devices.tsx";
import { isComposingKey, useShortcut } from "../workbench/shortcuts.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { useWorkbenchOverlays } from "../workbench/workbench-overlays.tsx";
import { AccountSections } from "./desktop-account-settings.tsx";
import { DesktopAppearance } from "./desktop-appearance.tsx";
import { DesktopCompanion } from "./desktop-companion.tsx";
import { DesktopGeneral } from "./desktop-general.tsx";
import { KeyboardSettings } from "./keyboard-settings.tsx";
import {
  closeSettingsLink,
  resolveSection,
  settingsLink,
  settingsParamSchema,
  settingsSections,
  type SettingsSection,
} from "./settings-links.ts";
import { useSettingsLink } from "./use-settings-link.ts";
import { WebSettingsAccount } from "./web-settings-account.tsx";

// 设置弹窗：叠在工作台上，左侧分区导航，右侧当前分区；打开与否、哪个分区都由地址里的 `settings` 决定
// （见 settings-links.ts）。桌面与 Web 同一个弹窗，窄屏撑满视口、导航改成顶部一行。改动即时生效，没有保存按钮。

const LABELS: Record<SettingsSection, string> = {
  general: "General",
  appearance: "Appearance",
  keyboard: "Shortcuts",
  account: "Account and devices",
};

function CloseIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

/**
 * 设置导航（DeskSettingsNav）：各分区一行，选中项 `aria-current="page"`。切分区替换当前历史记录，
 * 后退直接关掉弹窗，不在分区之间来回。
 */
export function DeskSettingsNav({
  section,
  sections,
}: {
  section: SettingsSection;
  sections: readonly SettingsSection[];
}) {
  return (
    <nav
      aria-label="Settings"
      className="flex gap-px max-sm:overflow-x-auto max-sm:px-3 max-sm:pb-2 sm:flex-col sm:px-2"
    >
      {sections.map((item) => (
        <Link
          key={item}
          {...settingsLink(item, true)}
          {...(item === section && { "aria-current": "page" as const })}
          className={cn(
            "flex h-7.5 flex-none items-center rounded-row px-2.5 text-body",
            item === section
              ? "bg-fill-selected font-medium text-fg"
              : "text-fg-muted hover:bg-fill-hover",
          )}
        >
          {LABELS[item]}
        </Link>
      ))}
    </nav>
  );
}

function SectionBody({ section }: { section: SettingsSection }) {
  const { host, localEnvironmentId, service } = useWorkbench();
  if (section === "general") return <DesktopGeneral />;
  if (section === "appearance") return <DesktopAppearance />;
  if (section === "keyboard") return <KeyboardSettings />;
  if (host)
    return (
      <>
        <AccountSections />
        <DesktopCompanion />
        <DesktopDevices />
      </>
    );
  if (service) return <WebSettingsAccount service={service} />;
  return (
    <p className="text-body text-fg-muted">
      {localEnvironmentId === undefined
        ? "No account service selected. Open Sigo from your service link."
        : "No account service configured. This computer can only be used locally; other devices cannot connect through an account."}
    </p>
  );
}

/**
 * 工作台上的设置弹窗。分区由地址给出，不属于这个壳的分区（托管 Web 的「通用」）回落到默认分区。
 * 只能放在工作台里（WorkbenchContext 之内）。
 */
export function SettingsDialog() {
  // 根路由已校验过 `settings`；非严格模式下类型是各路由 search 的并集，这里再收窄一次。
  const requested = settingsParamSchema.parse(
    useSearch({ strict: false, select: (search) => search.settings }),
  );
  const { host, localEnvironmentId } = useWorkbench();
  const navigate = useNavigate();
  const settings = useSettingsLink();
  const keyboard = useSettingsLink("keyboard");
  const local = localEnvironmentId !== undefined;
  const section = requested && resolveSection(requested, { host, local });
  useShortcut("settings", () => void navigate(settings));
  useShortcut("keyboard-settings", () => void navigate(keyboard));
  return section && <OpenSettingsDialog section={section} local={local} />;
}

function OpenSettingsDialog({ section, local }: { section: SettingsSection; local: boolean }) {
  const navigate = useNavigate();
  const { openPalette, paletteUnavailable, captureFocus, restoreFocus } = useWorkbenchOverlays();
  // 这个实例只承载一次打开，切分区不替换实例，关闭重开会获得新的代次。
  const generation = useRef<number | undefined>(undefined);
  const paletteReason = useId();
  return (
    <Dialog
      open
      closeOnRouteChange={false}
      onOpenChange={(open) => {
        if (!open) void navigate(closeSettingsLink());
      }}
    >
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={() => {
          generation.current = captureFocus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (generation.current !== undefined) restoreFocus(generation.current);
        }}
        onEscapeKeyDown={(event) => {
          if (
            isComposingKey(event) ||
            (event.target instanceof Element && event.target.closest("[data-shortcut-recorder]"))
          )
            event.preventDefault();
        }}
        aria-describedby={undefined}
        className={cn(
          // 画板 DeskAppearance / DeskDevices（决策 0039）：底色 card-dim，比窗口 ground 亮一档，分组卡片 card 仍高一层。
          "flex gap-0 overflow-hidden border-line-hair bg-surface-card-dim p-0 shadow-modal",
          "max-sm:top-0 max-sm:flex-col max-sm:rounded-none",
          "sm:h-170 sm:max-h-[calc(100dvh-4rem)] sm:max-w-240 sm:rounded-panel",
        )}
      >
        <aside className="flex flex-none flex-col gap-3 max-sm:pt-4 sm:w-52 sm:border-r sm:border-line-hair sm:py-4">
          <DialogTitle className="px-4.5 text-body-lg font-semibold">Settings</DialogTitle>
          <DeskSettingsNav section={section} sections={settingsSections(local)} />
          <Button
            type="button"
            variant="ghost"
            size="small"
            onClick={() => openPalette(true)}
            disabled={paletteUnavailable !== undefined}
            aria-describedby={paletteUnavailable ? paletteReason : undefined}
            className="mx-2 self-start"
          >
            Open command palette
          </Button>
          {paletteUnavailable && (
            <p id={paletteReason} className="m-0 px-3 text-caption text-fg-muted">
              {paletteUnavailable}
            </p>
          )}
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex flex-none items-center gap-3 border-b border-line-hair py-3 pr-3 pl-8 max-sm:pl-4">
            <h2 className="m-0 flex-1 text-body-lg font-semibold">{LABELS[section]}</h2>
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="small" aria-label="Close settings">
                <CloseIcon />
              </Button>
            </DialogClose>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div
              data-layout="settings"
              className="mx-auto flex max-w-180 flex-col gap-6 px-8 pt-6 pb-8 max-sm:px-4"
            >
              <SectionBody section={section} />
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
