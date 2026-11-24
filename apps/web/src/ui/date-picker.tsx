import * as React from "react";
import type { DateRange, DayButton, Matcher } from "react-day-picker";
import { format, setMonth, setYear, startOfMonth, type Locale } from "date-fns";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, Clock3Icon, XIcon } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";

import { cn } from "./lib/utils.js";
import { Button } from "./button.js";
import { Calendar } from "./calendar.js";

// 浮层壳在 HERD-17 迁入完整 Popover 前先在本文件内联；date-picker 只依赖 Radix Popover 原语。
const POPOVER_CONTENT_CLASS =
  "bg-popover text-popover-foreground border-overlay-ring shadow-overlay z-(--z-overlay) border outline-hidden rounded-container max-w-[768px] origin-(--radix-popover-content-transform-origin) overflow-clip";

interface ShortcutItem {
  label: string;
  value: DateRange;
}

interface DatePickerShortcutsProps {
  shortcuts: ShortcutItem[];
  onSelect: (value: DateRange) => void;
  isMobile?: boolean;
}

function DatePickerShortcuts({ shortcuts, onSelect, isMobile }: DatePickerShortcutsProps) {
  if (isMobile) {
    return (
      <div className="border-border flex gap-1 border-b px-4 py-3">
        {shortcuts.map((item) => (
          <button
            key={item.label}
            type="button"
            className="text-muted-foreground hover:bg-fill hover:text-foreground rounded-control text-body flex h-10 flex-1 cursor-pointer items-center justify-center px-4 py-2 font-medium whitespace-nowrap transition-colors"
            onClick={() => onSelect(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="border-border flex w-[139px] shrink-0 flex-col gap-1 border-r px-4 py-3">
      {shortcuts.map((item) => (
        <button
          key={item.label}
          type="button"
          className="text-muted-foreground hover:bg-fill hover:text-foreground rounded-control text-body cursor-pointer px-4 py-2 text-left font-medium whitespace-nowrap transition-colors"
          onClick={() => onSelect(item.value)}
        >
          {item.label}
        </button>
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

function DatePickerFooter({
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

function DatePickerTimeField({ value, onChange, label = "Time" }: DatePickerTimeFieldProps) {
  return (
    <div className="border-border flex w-[280px] items-center gap-4 border-t pt-3">
      <span className="text-muted-foreground text-body shrink-0 font-normal">{label}</span>
      <div className="relative flex-1">
        <input
          type="time"
          step={60}
          value={value}
          onChange={(event) => {
            if (!event.target.value) return;
            onChange(event.target.value);
          }}
          className="border-border text-foreground focus:border-ring rounded-control text-body h-10 w-full border bg-transparent px-4 pr-11 font-medium [color-scheme:dark] transition-colors outline-none [&::-webkit-calendar-picker-indicator]:hidden"
        />
        <span className="text-muted-foreground pointer-events-none absolute inset-y-0 right-4 flex items-center">
          <Clock3Icon className="size-4" />
        </span>
      </div>
    </div>
  );
}

function buildDisabledMatcher(minDate?: Date, maxDate?: Date): Matcher[] | undefined {
  const matchers: Matcher[] = [];
  if (minDate) matchers.push({ before: minDate });
  if (maxDate) matchers.push({ after: maxDate });
  return matchers.length > 0 ? matchers : undefined;
}

const darkCalendarClassNames = {
  root: "w-fit bg-transparent",
  months: "relative flex flex-col gap-4 md:flex-row",
  month: "flex w-full flex-col gap-3",
  week: "flex w-full",
  nav: "hidden",
  month_caption: "hidden",
  weekdays: "flex",
  weekday:
    "flex-1 rounded-full text-body font-normal text-foreground select-none size-10 flex items-center justify-center",
  day: "group/day relative size-10 p-0 text-center select-none",
  outside: "text-muted-foreground aria-selected:text-muted-foreground",
  disabled: "text-muted-foreground opacity-50",
  today: "text-foreground",
  range_start: "bg-fill rounded-l-full last:rounded-r-full",
  range_middle: "bg-fill first:rounded-l-full last:rounded-r-full",
  range_end: "bg-fill rounded-r-full first:rounded-l-full",
};

function formatTimeValue(date?: Date): string {
  const source = date ?? new Date();
  const hours = String(source.getHours()).padStart(2, "0");
  const minutes = String(source.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function applyTimeToDate(date: Date, timeValue: string): Date {
  const [hoursString = "0", minutesString = "0"] = timeValue.split(":");
  const nextDate = new Date(date);
  nextDate.setHours(Number(hoursString), Number(minutesString), 0, 0);
  return nextDate;
}

function handleKeyboardActivation(event: React.KeyboardEvent<HTMLElement>, onActivate: () => void) {
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  onActivate();
}

function DatePickerDayButton({
  className,
  day,
  modifiers,
  ...props
}: React.ComponentProps<typeof DayButton>) {
  const ref = React.useRef<HTMLButtonElement>(null);
  const isFocused = modifiers["focused"];
  React.useEffect(() => {
    if (isFocused) ref.current?.focus();
  }, [isFocused]);

  const isRangeStart = modifiers["range_start"];
  const isRangeEnd = modifiers["range_end"];
  const isRangeMiddle = modifiers["range_middle"];
  const isSelectedSingle = modifiers["selected"] && !isRangeStart && !isRangeEnd && !isRangeMiddle;
  const isTodayOnly =
    modifiers["today"] && !isRangeStart && !isRangeEnd && !isRangeMiddle && !isSelectedSingle;

  return (
    <button
      ref={ref}
      type="button"
      data-day={day.date.toLocaleDateString()}
      className={cn(
        "text-foreground text-body relative z-10 flex size-10 cursor-pointer items-center justify-center rounded-full font-normal transition-colors outline-none",
        isTodayOnly && "bg-fill",
        !(isSelectedSingle || isRangeStart || isRangeEnd) && "hover:bg-fill hover:text-foreground",
        (isSelectedSingle || isRangeStart || isRangeEnd) &&
          "bg-foreground text-background font-medium",
        isRangeMiddle && "text-foreground bg-transparent font-medium",
        className,
      )}
      {...props}
    />
  );
}

const FALLBACK_MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function buildMonthLabels(locale?: Locale): string[] {
  if (!locale) return FALLBACK_MONTH_LABELS;
  const reference = new Date(2024, 0, 1);
  return Array.from({ length: 12 }, (_, i) => format(setMonth(reference, i), "MMM", { locale }));
}

interface MonthGridProps {
  year: number;
  currentMonth?: number;
  onSelect: (month: number) => void;
  isMobile?: boolean;
  labels?: string[];
}

function MonthGrid({ year, currentMonth, onSelect, isMobile, labels }: MonthGridProps) {
  const resolvedLabels = labels ?? FALLBACK_MONTH_LABELS;
  return (
    <div
      className={cn(
        "flex w-[280px] flex-col",
        isMobile ? "min-h-[306px] gap-2" : "min-h-[285px] gap-1",
      )}
    >
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className="flex">
          {[0, 1, 2].map((col) => {
            const monthIndex = row * 3 + col;
            const isActive = currentMonth === monthIndex;
            return (
              <button
                key={monthIndex}
                type="button"
                onClick={() => onSelect(monthIndex)}
                aria-label={`${resolvedLabels[monthIndex]} ${year}`}
                className={cn(
                  "rounded-container text-body flex flex-1 cursor-pointer items-center justify-center py-1.5 font-medium transition-colors",
                  isActive ? "bg-fill text-foreground" : "text-foreground hover:bg-fill",
                )}
              >
                {resolvedLabels[monthIndex]}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const YEAR_PAGE_SIZE = 18;

interface YearGridProps {
  startYear: number;
  currentYear?: number;
  onSelect: (year: number) => void;
  isMobile?: boolean;
}

function YearGrid({ startYear, currentYear, onSelect, isMobile }: YearGridProps) {
  return (
    <div
      className={cn(
        "flex w-[280px] flex-col",
        isMobile ? "min-h-[306px] gap-2" : "min-h-[285px] gap-1",
      )}
    >
      {[0, 1, 2, 3, 4, 5].map((row) => (
        <div key={row} className="flex">
          {[0, 1, 2].map((col) => {
            const year = startYear + row * 3 + col;
            const isActive = currentYear === year;
            return (
              <button
                key={year}
                type="button"
                onClick={() => onSelect(year)}
                aria-current={isActive ? "date" : undefined}
                className={cn(
                  "rounded-container text-body flex flex-1 cursor-pointer items-center justify-center py-1.5 font-medium transition-colors",
                  isActive
                    ? "bg-fill text-foreground"
                    : "text-muted-foreground hover:bg-fill hover:text-foreground",
                )}
              >
                {year}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

type CalendarView = "days" | "months" | "years";

interface DatePickerCalendarHeaderProps {
  displayMonth: Date;
  view: CalendarView;
  yearPageStart: number;
  onPrev: () => void;
  onNext: () => void;
  onClickMonth: () => void;
  onClickYear: () => void;
  locale?: Locale | undefined;
}

function DatePickerCalendarHeader({
  displayMonth,
  view,
  yearPageStart,
  onPrev,
  onNext,
  onClickMonth,
  onClickYear,
  locale,
}: DatePickerCalendarHeaderProps) {
  const yearPageEnd = yearPageStart + YEAR_PAGE_SIZE - 1;
  const formatOptions = locale ? { locale } : {};

  return (
    <div className="flex h-[34px] w-[280px] items-center justify-between">
      <button
        type="button"
        aria-label="Previous month"
        onClick={onPrev}
        className="text-foreground hover:bg-fill rounded-container flex size-[34px] cursor-pointer items-center justify-center transition-colors"
      >
        <ChevronLeftIcon className="size-5" />
      </button>

      <div className="flex items-center gap-2">
        {view === "years" ? (
          <span className="text-foreground text-body font-medium">
            {yearPageStart} – {yearPageEnd}
          </span>
        ) : view === "months" ? (
          <button
            type="button"
            onClick={onClickYear}
            className="text-foreground hover:bg-fill rounded-container text-body cursor-pointer px-2 py-1.5 font-medium transition-colors"
          >
            {format(displayMonth, "yyyy", formatOptions)}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onClickMonth}
              className="text-foreground hover:bg-fill rounded-container text-body cursor-pointer px-2 py-1.5 font-medium transition-colors"
            >
              {format(displayMonth, "MMMM", formatOptions)}
            </button>
            <button
              type="button"
              onClick={onClickYear}
              className="text-foreground hover:bg-fill rounded-container text-body cursor-pointer px-2 py-1.5 font-medium transition-colors"
            >
              {format(displayMonth, "yyyy", formatOptions)}
            </button>
          </>
        )}
      </div>

      <button
        type="button"
        aria-label="Next month"
        onClick={onNext}
        className="text-foreground hover:bg-fill rounded-container flex size-[34px] cursor-pointer items-center justify-center transition-colors"
      >
        <ChevronRightIcon className="size-5" />
      </button>
    </div>
  );
}

function DatePickerPanel({
  shortcuts,
  displayMonth,
  view,
  yearPageStart,
  onPrev,
  onNext,
  onClickMonth,
  onClickYear,
  onSelectShortcut,
  children,
  footer,
  locale,
}: {
  shortcuts?: ShortcutItem[] | undefined;
  displayMonth: Date;
  view: CalendarView;
  yearPageStart: number;
  onPrev: () => void;
  onNext: () => void;
  onClickMonth: () => void;
  onClickYear: () => void;
  onSelectShortcut: (range: DateRange) => void;
  children: React.ReactNode;
  footer?: React.ReactNode | undefined;
  locale?: Locale | undefined;
}) {
  return (
    <>
      <div className="flex">
        {shortcuts && shortcuts.length > 0 && (
          <DatePickerShortcuts shortcuts={shortcuts} onSelect={onSelectShortcut} />
        )}
        <div className="flex flex-col gap-3 px-6 py-5">
          <DatePickerCalendarHeader
            displayMonth={displayMonth}
            view={view}
            yearPageStart={yearPageStart}
            onPrev={onPrev}
            onNext={onNext}
            onClickMonth={onClickMonth}
            onClickYear={onClickYear}
            locale={locale}
          />
          {children}
        </div>
      </div>
      {footer}
    </>
  );
}

interface DatePickerProps {
  value?: Date | undefined;
  onChange?: (date: Date | undefined) => void;
  onClear?: () => void;
  placeholder?: string;
  displayFormat?: string;
  disabled?: boolean;
  minDate?: Date;
  maxDate?: Date;
  className?: string;
  triggerClassName?: string;
  shortcuts?: ShortcutItem[];
  showFooter?: boolean;
  cancelLabel?: string;
  confirmLabel?: string;
  startWeekOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  showTime?: boolean;
  timeLabel?: string;
  locale?: Locale;
}

function DatePicker({
  value,
  onChange,
  onClear,
  placeholder = "Pick a date",
  displayFormat,
  disabled = false,
  minDate,
  maxDate,
  className,
  triggerClassName,
  shortcuts,
  showFooter = false,
  cancelLabel = "Cancel",
  confirmLabel = "Confirm",
  startWeekOn,
  showTime = false,
  timeLabel = "Time",
  locale,
}: DatePickerProps) {
  const monthLabels = buildMonthLabels(locale);
  const [open, setOpen] = React.useState(false);
  const [pendingDate, setPendingDate] = React.useState<Date | undefined>(value);
  const [displayMonth, setDisplayMonth] = React.useState(() => value ?? new Date());
  const [timeValue, setTimeValue] = React.useState(() => formatTimeValue(value));
  const [view, setView] = React.useState<CalendarView>("days");
  const [yearPageStart, setYearPageStart] = React.useState(() => {
    const y = (value ?? new Date()).getFullYear();
    return y - (y % YEAR_PAGE_SIZE);
  });
  const disabledMatcher = buildDisabledMatcher(minDate, maxDate);
  const resolvedDisplayFormat = displayFormat ?? (showTime ? "PPP HH:mm" : "PPP");
  const formatOptions = locale ? { locale } : {};

  function handleOpenChange(next: boolean) {
    if (next) {
      setPendingDate(value);
      const d = value ?? new Date();
      setDisplayMonth(d);
      setTimeValue(formatTimeValue(d));
      setView("days");
      const y = d.getFullYear();
      setYearPageStart(y - (y % YEAR_PAGE_SIZE));
    }
    setOpen(next);
  }

  function handlePrev() {
    if (view === "days") {
      setDisplayMonth((prev) => {
        const d = new Date(prev);
        d.setMonth(d.getMonth() - 1);
        return d;
      });
    } else if (view === "months") {
      setDisplayMonth((prev) => {
        const d = new Date(prev);
        d.setFullYear(d.getFullYear() - 1);
        return d;
      });
    } else {
      setYearPageStart((prev) => prev - YEAR_PAGE_SIZE);
    }
  }

  function handleNext() {
    if (view === "days") {
      setDisplayMonth((prev) => {
        const d = new Date(prev);
        d.setMonth(d.getMonth() + 1);
        return d;
      });
    } else if (view === "months") {
      setDisplayMonth((prev) => {
        const d = new Date(prev);
        d.setFullYear(d.getFullYear() + 1);
        return d;
      });
    } else {
      setYearPageStart((prev) => prev + YEAR_PAGE_SIZE);
    }
  }

  function handleSelectMonth(monthIndex: number) {
    setDisplayMonth((prev) => startOfMonth(setMonth(prev, monthIndex)));
    setView("days");
  }

  function handleSelectYear(year: number) {
    setDisplayMonth((prev) => startOfMonth(setYear(prev, year)));
    setView("months");
  }

  function handleConfirm() {
    onChange?.(pendingDate);
    setOpen(false);
  }

  function handleCancel() {
    setPendingDate(value);
    setOpen(false);
  }

  function handleShortcutSelect(range: DateRange) {
    const date = range.from ? applyTimeToDate(range.from, timeValue) : undefined;
    if (showFooter) {
      setPendingDate(date);
      if (date) setDisplayMonth(date);
    } else {
      onChange?.(date);
      if (!showTime) {
        setOpen(false);
      }
    }
  }

  function handleTimeChange(nextTime: string) {
    setTimeValue(nextTime);

    if (showFooter) {
      setPendingDate((prev) => (prev ? applyTimeToDate(prev, nextTime) : prev));
      return;
    }

    if (value) {
      onChange?.(applyTimeToDate(value, nextTime));
    }
  }

  function handleSelectDate(date: Date | undefined) {
    const nextDate = date ? applyTimeToDate(date, timeValue) : undefined;
    if (showFooter) {
      setPendingDate(nextDate);
    } else {
      onChange?.(nextDate);
      if (!showTime) {
        setOpen(false);
      }
    }
  }

  const selectedDate = showFooter ? pendingDate : value;

  const triggerButton = (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        "border-input rounded-container text-body inline-flex h-10 w-full cursor-pointer items-center gap-2 border px-3 py-[9px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        value ? "text-foreground" : "text-muted-foreground",
        triggerClassName,
      )}
    >
      <CalendarIcon className="size-5 shrink-0" />
      {value ? (
        <>
          <span className="flex-1 truncate text-left">
            {format(value, resolvedDisplayFormat, formatOptions)}
          </span>
          {onClear && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear date"
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
              onKeyDown={(event) => handleKeyboardActivation(event, onClear)}
              className="bg-foreground text-background flex size-5 shrink-0 items-center justify-center rounded-full"
            >
              <XIcon className="size-3" />
            </span>
          )}
        </>
      ) : (
        <span className="flex-1 truncate text-left">{placeholder}</span>
      )}
    </button>
  );

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger asChild>{triggerButton}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          data-slot="date-picker-content"
          align="start"
          sideOffset={4}
          className={cn(POPOVER_CONTENT_CLASS, "w-auto border-none p-0 shadow-lg", className)}
        >
          <DatePickerPanel
            shortcuts={shortcuts}
            displayMonth={displayMonth}
            view={view}
            yearPageStart={yearPageStart}
            onPrev={handlePrev}
            onNext={handleNext}
            onClickMonth={() => setView(view === "months" ? "days" : "months")}
            onClickYear={() => setView(view === "years" ? "days" : "years")}
            onSelectShortcut={handleShortcutSelect}
            locale={locale}
            footer={
              showFooter ? (
                <DatePickerFooter
                  onCancel={handleCancel}
                  onConfirm={handleConfirm}
                  confirmDisabled={!pendingDate}
                  cancelLabel={cancelLabel}
                  confirmLabel={confirmLabel}
                />
              ) : undefined
            }
          >
            {view === "days" && (
              <Calendar
                mode="single"
                month={displayMonth}
                onMonthChange={setDisplayMonth}
                selected={selectedDate}
                onSelect={handleSelectDate}
                weekStartsOn={startWeekOn}
                locale={locale}
                disabled={disabledMatcher}
                classNames={darkCalendarClassNames}
                className="bg-transparent p-0 [--cell-size:40px]"
                components={{ DayButton: DatePickerDayButton }}
              />
            )}
            {view === "months" && (
              <MonthGrid
                year={displayMonth.getFullYear()}
                currentMonth={displayMonth.getMonth()}
                onSelect={handleSelectMonth}
                labels={monthLabels}
              />
            )}
            {view === "years" && (
              <YearGrid
                startYear={yearPageStart}
                currentYear={displayMonth.getFullYear()}
                onSelect={handleSelectYear}
              />
            )}
            {showTime && (
              <DatePickerTimeField value={timeValue} onChange={handleTimeChange} label={timeLabel} />
            )}
          </DatePickerPanel>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

interface DateRangePickerProps {
  value?: DateRange | undefined;
  onChange?: (range: DateRange | undefined) => void;
  onClear?: () => void;
  clearable?: boolean;
  placeholder?: string;
  displayFormat?: string;
  separator?: string;
  disabled?: boolean;
  minDate?: Date;
  maxDate?: Date;
  numberOfMonths?: number;
  className?: string;
  triggerClassName?: string;
  shortcuts?: ShortcutItem[];
  showFooter?: boolean;
  cancelLabel?: string;
  confirmLabel?: string;
  startWeekOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  locale?: Locale;
  side?: "top" | "right" | "bottom" | "left";
}

function DateRangePicker({
  value,
  onChange,
  onClear,
  clearable = false,
  placeholder = "Pick a date range",
  displayFormat = "yyyy/MM/dd",
  separator = "~",
  disabled = false,
  minDate,
  maxDate,
  numberOfMonths = 1,
  className,
  triggerClassName,
  shortcuts,
  showFooter = true,
  cancelLabel = "Cancel",
  confirmLabel = "Confirm",
  startWeekOn,
  locale,
  side = "bottom",
}: DateRangePickerProps) {
  const monthLabels = buildMonthLabels(locale);
  const [open, setOpen] = React.useState(false);
  const [pendingRange, setPendingRange] = React.useState<DateRange | undefined>(value);
  const [displayMonth, setDisplayMonth] = React.useState(() => value?.from ?? new Date());
  const [view, setView] = React.useState<CalendarView>("days");
  const [yearPageStart, setYearPageStart] = React.useState(() => {
    const y = (value?.from ?? new Date()).getFullYear();
    return y - (y % YEAR_PAGE_SIZE);
  });
  const disabledMatcher = buildDisabledMatcher(minDate, maxDate);
  const formatOptions = locale ? { locale } : {};
  const shouldShowClear = clearable && value?.from !== undefined;

  function handleOpenChange(next: boolean) {
    if (next) {
      setPendingRange(value);
      const d = value?.from ?? new Date();
      setDisplayMonth(d);
      setView("days");
      const y = d.getFullYear();
      setYearPageStart(y - (y % YEAR_PAGE_SIZE));
    }
    setOpen(next);
  }

  function handlePrev() {
    if (view === "days") {
      setDisplayMonth((prev) => {
        const d = new Date(prev);
        d.setMonth(d.getMonth() - 1);
        return d;
      });
    } else if (view === "months") {
      setDisplayMonth((prev) => {
        const d = new Date(prev);
        d.setFullYear(d.getFullYear() - 1);
        return d;
      });
    } else {
      setYearPageStart((prev) => prev - YEAR_PAGE_SIZE);
    }
  }

  function handleNext() {
    if (view === "days") {
      setDisplayMonth((prev) => {
        const d = new Date(prev);
        d.setMonth(d.getMonth() + 1);
        return d;
      });
    } else if (view === "months") {
      setDisplayMonth((prev) => {
        const d = new Date(prev);
        d.setFullYear(d.getFullYear() + 1);
        return d;
      });
    } else {
      setYearPageStart((prev) => prev + YEAR_PAGE_SIZE);
    }
  }

  function handleSelectMonth(monthIndex: number) {
    setDisplayMonth((prev) => startOfMonth(setMonth(prev, monthIndex)));
    setView("days");
  }

  function handleSelectYear(year: number) {
    setDisplayMonth((prev) => startOfMonth(setYear(prev, year)));
    setView("months");
  }

  function handleConfirm() {
    onChange?.(pendingRange);
    setOpen(false);
  }

  function handleCancel() {
    setPendingRange(value);
    setOpen(false);
  }

  function handleShortcutSelect(range: DateRange) {
    if (showFooter) {
      setPendingRange(range);
      if (range.from) setDisplayMonth(range.from);
    } else {
      onChange?.(range);
    }
  }

  function handleSelectRange(nextRange: DateRange | undefined) {
    if (showFooter) {
      setPendingRange(nextRange);
    } else {
      onChange?.(nextRange);
    }
  }

  function handleClear() {
    if (onClear) {
      onClear();
      return;
    }
    onChange?.(undefined);
  }

  const selectedRange = showFooter ? pendingRange : value;

  const triggerButton = (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        "border-input rounded-container text-body inline-flex h-10 w-full cursor-pointer items-center gap-2 border px-3 py-[9px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        value?.from ? "text-foreground" : "text-muted-foreground",
        triggerClassName,
      )}
    >
      <CalendarIcon className="size-5 shrink-0" />
      {value?.from ? (
        <>
          <span className="flex-1 truncate text-left">
            {format(value.from, displayFormat, formatOptions)}
            {value.to && ` ${separator} ${format(value.to, displayFormat, formatOptions)}`}
          </span>
          {shouldShowClear && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear date range"
              onClick={(e) => {
                e.stopPropagation();
                handleClear();
              }}
              onKeyDown={(event) => handleKeyboardActivation(event, handleClear)}
              className="bg-foreground text-background flex size-5 shrink-0 items-center justify-center rounded-full"
            >
              <XIcon className="size-3" />
            </span>
          )}
        </>
      ) : (
        <span className="flex-1 truncate text-left">{placeholder}</span>
      )}
    </button>
  );

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger asChild>{triggerButton}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          data-slot="date-range-picker-content"
          align="start"
          side={side}
          sideOffset={4}
          className={cn(POPOVER_CONTENT_CLASS, "w-auto border-none p-0 shadow-lg", className)}
        >
          <DatePickerPanel
            shortcuts={shortcuts}
            displayMonth={displayMonth}
            view={view}
            yearPageStart={yearPageStart}
            onPrev={handlePrev}
            onNext={handleNext}
            onClickMonth={() => setView(view === "months" ? "days" : "months")}
            onClickYear={() => setView(view === "years" ? "days" : "years")}
            onSelectShortcut={handleShortcutSelect}
            locale={locale}
            footer={
              showFooter ? (
                <DatePickerFooter
                  onCancel={handleCancel}
                  onConfirm={handleConfirm}
                  confirmDisabled={!pendingRange?.from || !pendingRange?.to}
                  cancelLabel={cancelLabel}
                  confirmLabel={confirmLabel}
                />
              ) : undefined
            }
          >
            {view === "days" && (
              <Calendar
                mode="range"
                month={displayMonth}
                onMonthChange={setDisplayMonth}
                selected={selectedRange}
                onSelect={handleSelectRange}
                numberOfMonths={numberOfMonths}
                weekStartsOn={startWeekOn}
                locale={locale}
                disabled={disabledMatcher}
                classNames={darkCalendarClassNames}
                className="bg-transparent p-0 [--cell-size:40px]"
                components={{ DayButton: DatePickerDayButton }}
              />
            )}
            {view === "months" && (
              <MonthGrid
                year={displayMonth.getFullYear()}
                currentMonth={displayMonth.getMonth()}
                onSelect={handleSelectMonth}
                labels={monthLabels}
              />
            )}
            {view === "years" && (
              <YearGrid
                startYear={yearPageStart}
                currentYear={displayMonth.getFullYear()}
                onSelect={handleSelectYear}
              />
            )}
          </DatePickerPanel>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export { DatePicker, DateRangePicker, DatePickerShortcuts, DatePickerFooter };
export type { DatePickerProps, DateRangePickerProps, ShortcutItem, DateRange };
