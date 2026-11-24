import * as React from "react";
import { Clock3Icon } from "lucide-react";
import type { DateRange } from "react-day-picker";

import { Button } from "../button.js";
import { cn } from "../lib/utils.js";
import type { ShortcutItem } from "./datePickerShared.js";

interface DatePickerShortcutsProps {
  shortcuts: ShortcutItem[];
  onSelect: (value: DateRange) => void;
  isMobile?: boolean;
}

export function DatePickerShortcuts({
  shortcuts,
  onSelect,
  isMobile,
}: DatePickerShortcutsProps) {
  if (isMobile) {
    return (
      <div className="border-border flex gap-1 border-b px-4 py-3">
        {shortcuts.map((item) => (
          <Button
            key={item.label}
            type="button"
            variant="ghost"
            size="large"
            className="text-muted-foreground hover:text-foreground flex-1 px-4 py-2"
            onClick={() => onSelect(item.value)}
          >
            {item.label}
          </Button>
        ))}
      </div>
    );
  }

  return (
    <div className="border-border flex w-[139px] shrink-0 flex-col gap-1 border-r px-4 py-3">
      {shortcuts.map((item) => (
        <Button
          key={item.label}
          type="button"
          variant="ghost"
          size="large"
          className="text-muted-foreground hover:text-foreground justify-start px-4 py-2 text-left"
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
        "border-border flex items-center gap-2.5 border-t px-2.5 py-3",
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
    <div className="border-border flex w-[280px] items-center gap-4 border-t pt-3">
      <label htmlFor={inputId} className="text-muted-foreground text-body shrink-0 font-normal">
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
          className="border-border text-foreground focus:border-ring rounded-control text-body h-10 w-full border bg-transparent px-4 pr-11 font-medium transition-colors outline-none [&::-webkit-calendar-picker-indicator]:hidden"
        />
        <span className="text-muted-foreground pointer-events-none absolute inset-y-0 right-4 flex items-center">
          <Clock3Icon className="size-4" />
        </span>
      </div>
    </div>
  );
}
