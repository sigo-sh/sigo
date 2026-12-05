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
import { PlanAndUsagePanel } from "./plan-and-usage.tsx";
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

// Settings dialog: overlays the workbench with section navigation on the left and the active section on the right;
// open state and active section are driven by the `settings` query param (see settings-links.ts). Shared across
// desktop and Web; on narrow viewports it fills the screen with a top navigation bar. Changes apply immediately with no Save button.

const LABELS: Record<SettingsSection, string> = {
  general: "General",
  appearance: "Appearance",
  keyboard: "Shortcuts",
  account: "Account and devices",
  plan: "Plan and usage",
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
 * Settings navigation (DeskSettingsNav): one row per section with `aria-current="page"` on the active item.
 * Switching sections replaces the current history entry so Back closes the dialog directly without cycling through sections.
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
  if (section === "plan") return <PlanAndUsagePanel />;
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
 * Workbench settings dialog. Section comes from the URL; sections unsupported in the current shell (e.g. "General"
 * on hosted Web) fall back to the default section. Must be mounted inside the workbench (within WorkbenchContext).
 */
export function SettingsDialog() {
  // Root route already validated `settings`; under non-strict mode its type is a union across route searches, so narrow it again.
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
  // This instance spans one open session; switching sections keeps it mounted, while closing and reopening starts a new generation.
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
          // Boards DeskAppearance / DeskDevices (ADR-0039): surface card-dim sits one step brighter than window ground, with group cards one layer higher.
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
