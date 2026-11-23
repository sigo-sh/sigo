// web 统一触发候选面板（ADR-0365 §4 / §9，SIG-249）：@ 提及、$ 币种、/ 技能共用一套列表。
// 只画壳喂进来的选项；数据源与过滤归各 context / 壳。点候选不抢走输入框焦点（按下时阻止默认失焦）。
import type { ReactNode } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

export interface TriggerPickerOption {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly note?: string;
}

function keepComposerFocus(event: { preventDefault: () => void }) {
  event.preventDefault();
}

export function TriggerPicker({
  testID,
  title,
  options,
  emptyText,
  loading = false,
  footer,
  onPick,
}: {
  readonly testID: string;
  readonly title?: string;
  readonly options: readonly TriggerPickerOption[];
  readonly emptyText?: string;
  readonly loading?: boolean;
  readonly footer?: ReactNode;
  readonly onPick: (option: TriggerPickerOption) => void;
}) {
  return (
    <div
      data-testid={testID}
      className="border-overlay-ring bg-popover text-popover-foreground rounded-surface shadow-overlay flex max-h-64 flex-col overflow-y-auto border p-2"
    >
      {title !== undefined && (
        <span className="text-caption text-muted-foreground px-2 py-1">{title}</span>
      )}
      {loading ? (
        <span className="text-label text-muted-foreground px-2 py-1">Loading…</span>
      ) : options.length === 0 ? (
        <span
          data-testid={`${testID}-empty`}
          className="text-label text-muted-foreground px-2 py-1"
        >
          {emptyText ?? ""}
        </span>
      ) : (
        options.map((option) => (
          <div key={option.id} className="flex flex-col">
            <Button
              type="button"
              variant="ghost"
              size="small"
              data-testid={`${testID}-option-${option.id}`}
              disabled={option.disabled === true}
              aria-selected={option.selected}
              className={cn(
                "h-auto justify-start gap-2 px-2 py-1.5 font-normal",
                option.disabled === true && "opacity-50",
              )}
              onMouseDown={keepComposerFocus}
              onClick={() => onPick(option)}
            >
              <span className="text-body text-foreground shrink-0 font-semibold">
                {option.label}
              </span>
              {option.hint !== undefined && option.hint !== "" && (
                <span className="text-label text-muted-foreground min-w-0 flex-1 truncate text-left">
                  {option.hint}
                </span>
              )}
              {option.selected === true && (
                <span className="text-caption text-muted-foreground">Selected</span>
              )}
            </Button>
            {option.note !== undefined && (
              <span className="text-caption text-muted-foreground pb-1 pl-4">{option.note}</span>
            )}
          </div>
        ))
      )}
      {footer}
    </div>
  );
}
