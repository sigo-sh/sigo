import { Clock3Icon } from "lucide-react";
import * as React from "react";
import type { DateRange } from "react-day-picker";

import { Button } from "../button.tsx";
import { cn } from "../lib/utils.ts";
import type { ShortcutItem } from "./datePickerShared.ts";

interface DatePickerShortcutsProps {
  shortcuts: ShortcutItem[];
  onSelect: (value: DateRange) => void;
  isMobile?: boolean;
}

export function DatePickerShortcuts({ shortcuts, onSelect, isMobile }: DatePickerShortcutsProps) {
  if (isMobile) {
    return (
      <div className="flex gap-1 border-b border-border px-4 py-3">
        {shortcuts.map((item) => (
          <Button
            key={item.label}
            type="button"
            variant="ghost"
            size="large"
            className="flex-1 px-4 py-2 text-muted-foreground hover:text-foreground"
            onClick={() => onSelect(item.value)}
          >
            {item.label}
          </Button>
        ))}
      </div>
    );
  }

  return (
    <div className="flex w-[139px] shrink-0 flex-col gap-1 border-r border-border px-4 py-3">
      {shortcuts.map((item) => (
        <Button
          key={item.label}
          type="button"
          variant="ghost"
          size="large"
          className="justify-start px-4 py-2 text-left text-muted-foreground hover:text-foreground"
          onClick={() => onSelect(item.value)}
        >
          {item.label}
        </Button>
      ))}
    </div>
  );
}

interface DatePickerFooterProps {
  onCancel: () => void;
  onConfirm: () => void;
  confirmDisabled?: boolean;
  cancelLabel?: string;
  confirmLabel?: string;
  isMobile?: boolean;
}

export function DatePickerFooter({
  onCancel,
  onConfirm,
  confirmDisabled = false,
  cancelLabel = "Cancel",
  confirmLabel = "Confirm",
  isMobile,
}: DatePickerFooterProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 border-t border-border px-2.5 py-3",
        isMobile ? "justify-center" : "justify-end",
      )}
    >
      <Button
        variant="secondary"
        size="regular"
        className={cn(isMobile && "flex-1")}
        onClick={onCancel}
      >
        {cancelLabel}
      </Button>
      <Button
        variant="secondary"
        size="regular"
        className={cn(isMobile && "flex-1")}
        disabled={confirmDisabled}
        onClick={onConfirm}
      >
        {confirmLabel}
      </Button>
    </div>
  );
}

interface DatePickerTimeFieldProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}

export function DatePickerTimeField({ value, onChange, label = "Time" }: DatePickerTimeFieldProps) {
  const inputId = React.useId();
  return (
    <div className="flex w-[280px] items-center gap-4 border-t border-border pt-3">
      <label htmlFor={inputId} className="shrink-0 text-body font-normal text-muted-foreground">
        {label}
      </label>
      <div className="relative flex-1">
        <input
          id={inputId}
          type="time"
          step={60}
          value={value}
          onChange={(event) => {
            if (!event.target.value) return;
            onChange(event.target.value);
          }}
          className="h-10 w-full rounded-control border border-border bg-transparent px-4 pr-11 text-body font-medium text-foreground transition-colors outline-none focus:border-ring [&::-webkit-calendar-picker-indicator]:hidden"
        />
        <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-muted-foreground">
          <Clock3Icon className="size-4" />
        </span>
      </div>
    </div>
  );
}
