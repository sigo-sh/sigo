import { RadioGroup as RadioGroupPrimitive, Slot } from "radix-ui";
import * as React from "react";

import { cn } from "../lib/utils.ts";
import { RadioGroup } from "../radio-group.tsx";

interface SettingsSectionProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** Section title (`title` 600, h2) */
  title: React.ReactNode;
  /** One-line description under the title */
  description?: React.ReactNode;
  /** Actions on the right side of the title row */
  actions?: React.ReactNode;
}

/**
 * Section for settings pages: section title + one or more SettingsGroups.
 * Spacing between sections is handled by the host via `--section-gap`; no outer margin here.
 */
function SettingsSection({
  title,
  description,
  actions,
  className,
  children,
  ...props
}: SettingsSectionProps) {
  const titleId = React.useId();
  return (
    <section
      data-slot="settings-section"
      aria-labelledby={titleId}
      className={cn("flex flex-col gap-2", className)}
      {...props}
    >
      <div className="flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={titleId} className="text-title font-semibold text-fg">
            {title}
          </h2>
          {description && <p className="text-label text-fg-muted">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Grouped card: `--surface-card` background, `container` radius, border; `--line-hair` hairline dividers between rows */
function SettingsGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="settings-group"
      className={cn(
        "flex flex-col divide-y divide-line-hair rounded-card border border-line bg-surface-card",
        className,
      )}
      {...props}
    />
  );
}

interface SettingsRowProps extends React.ComponentProps<"div"> {
  /** Left-side label (`body` 500) */
  label: React.ReactNode;
  /** Description below the label (`label` muted) */
  description?: React.ReactNode;
  /** Leading identity element on the left of the row. Does not express status. */
  leading?: React.ReactNode;
  /**
   * ID of the right-side control. When set, renders the label as `<label htmlFor>` and attaches
   * `aria-describedby` for the description (when children is a single control element); when omitted, the right side is display-only.
   */
  htmlFor?: string;
}

/** Settings row: minimum height `--row-comfy`, label + description on left, control on right */
function SettingsRow({
  label,
  description,
  leading,
  htmlFor,
  className,
  children,
  ...props
}: SettingsRowProps) {
  const descriptionId = React.useId();
  // Description can only attach to a single control element; when children has multiple nodes or a fragment, render as-is without Slot (otherwise Radix Slot throws)
  const describes =
    htmlFor !== undefined &&
    description !== undefined &&
    React.isValidElement(children) &&
    children.type !== React.Fragment;
  return (
    <div
      data-slot="settings-row"
      className={cn("flex min-h-row-comfy items-center gap-4 px-panel-p py-2.5", className)}
      {...props}
    >
      {leading !== undefined && <div className="shrink-0">{leading}</div>}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {htmlFor === undefined ? (
          <span className="text-body font-medium text-fg">{label}</span>
        ) : (
          <label htmlFor={htmlFor} className="cursor-pointer text-body font-medium text-fg">
            {label}
          </label>
        )}
        {description && (
          <span id={descriptionId} className="text-label text-fg-muted">
            {description}
          </span>
        )}
      </div>
      {children !== undefined && (
        <div
          data-slot="settings-row-control"
          className="flex shrink-0 items-center gap-2 text-body text-fg-muted"
        >
          {describes ? (
            <Slot.Root aria-describedby={descriptionId}>{children}</Slot.Root>
          ) : (
            children
          )}
        </div>
      )}
    </div>
  );
}

interface SettingsChoiceGroupProps extends React.ComponentProps<typeof RadioGroup> {
  /** Screen-reader group name, e.g. "Theme". */
  "aria-label": string;
}

/**
 * Radio choice card group (DeskAppearance theme / terminal color scheme): equal-width grid.
 * Based on Radix RadioGroup; Tab lands on the checked card and arrow keys move and select across cards (roving tabindex).
 */
function SettingsChoiceGroup({ className, ...props }: SettingsChoiceGroupProps) {
  return (
    <RadioGroup
      data-slot="settings-choice-group"
      className={cn("grid auto-cols-fr grid-flow-col gap-3", className)}
      {...props}
    />
  );
}

interface SettingsChoiceCardProps extends React.ComponentProps<typeof RadioGroupPrimitive.Item> {
  /** Illustration in the upper half of the card (decorative; screen readers read only the card label). */
  preview?: React.ReactNode;
}

/**
 * Choice card: `hair` border when unchecked, `accent` border + 3px `accent-dim` halo (box-shadow ring) when checked.
 * Focus ring uses `outline`, separate from the checked halo, so both remain visible when focused and checked.
 */
function SettingsChoiceCard({ preview, className, children, ...props }: SettingsChoiceCardProps) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="settings-choice-card"
      className={cn(
        "flex cursor-pointer flex-col gap-2 rounded-card border border-line-hair bg-surface-card p-2.5 text-left text-body text-fg outline-none",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus/50",
        "aria-checked:border-accent aria-checked:ring-[3px] aria-checked:ring-accent-dim",
        className,
      )}
      {...props}
    >
      {preview !== undefined && <span aria-hidden="true">{preview}</span>}
      <span className="font-medium">{children}</span>
    </RadioGroupPrimitive.Item>
  );
}

export { SettingsChoiceCard, SettingsChoiceGroup, SettingsGroup, SettingsRow, SettingsSection };
export type {
  SettingsChoiceCardProps,
  SettingsChoiceGroupProps,
  SettingsRowProps,
  SettingsSectionProps,
};
