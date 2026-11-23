"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import type { DateRange, DayButton, Matcher } from "react-day-picker";
import { format, setMonth, setYear, startOfMonth, type Locale } from "date-fns";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, Clock3Icon, XIcon } from "lucide-react";

import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { Calendar } from "@sigla/uikit/ui/calendar";
import { useLocaleConfig } from "@sigla/uikit/ui/locale-provider";
import { Popover, PopoverContent, PopoverTrigger } from "@sigla/uikit/ui/popover";

// ---- 移动端底部弹出容器 ----

function DatePickerMobileOverlay({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-(--z-modal)">
      <div className="animate-in fade-in-0 absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="animate-in slide-in-from-bottom fade-in-0 bg-card rounded-t-container absolute inset-x-0 bottom-0 shadow-lg">
        {children}
      </div>
    </div>,
    document.body,
  );
}

// ---- 快捷选项 ----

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

// ---- 底部操作栏 ----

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

// ---- 通用工具 ----

function buildDisabledMatcher(minDate?: Date, maxDate?: Date): Matcher[] | undefined {
  const matchers: Matcher[] = [];
  if (minDate) matchers.push({ before: minDate });
  if (maxDate) matchers.push({ after: maxDate });
  return matchers.length > 0 ? matchers : undefined;
}

// ---- 暗色日历面板样式 ----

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

// 自定义 DayButton，覆盖默认的绿色主题色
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

// ---- 月份选择面板 ----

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

// 根据 locale 生成 12 个月份缩写，未传 locale 时回退到英文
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

// ---- 年份选择面板 ----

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

// ---- 自定义日历头部 + 视图切换 ----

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

  return (
    <div className="flex h-[34px] w-[280px] items-center justify-between">
      <button
        type="button"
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
            {format(displayMonth, "yyyy", locale ? { locale } : {})}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onClickMonth}
              className="text-foreground hover:bg-fill rounded-container text-body cursor-pointer px-2 py-1.5 font-medium transition-colors"
            >
              {format(displayMonth, "MMMM", locale ? { locale } : {})}
            </button>
            <button
              type="button"
              onClick={onClickYear}
              className="text-foreground hover:bg-fill rounded-container text-body cursor-pointer px-2 py-1.5 font-medium transition-colors"
            >
              {format(displayMonth, "yyyy", locale ? { locale } : {})}
            </button>
          </>
        )}
      </div>

      <button
        type="button"
        onClick={onNext}
        className="text-foreground hover:bg-fill rounded-container flex size-[34px] cursor-pointer items-center justify-center transition-colors"
      >
        <ChevronRightIcon className="size-5" />
      </button>
    </div>
  );
}

// ---- 单日期选择 ----

interface DatePickerProps {
  // 受控可清空值：onClear / onChange 本就回传 undefined，value 必须收得下。
  // 同文件 DateRangePickerProps.value 早已是 `| undefined`，此处原为漏网。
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
  cancelLabel: cancelLabelProp,
  confirmLabel: confirmLabelProp,
  startWeekOn,
  showTime = false,
  timeLabel: timeLabelProp,
  locale: localeProp,
}: DatePickerProps) {
  const localeCtx = useLocaleConfig();
  const commonLocaleConfig = localeCtx?.common;
  const datePickerLocaleConfig = localeCtx?.datePicker;
  const locale = localeProp ?? datePickerLocaleConfig?.locale;
  const cancelLabel = cancelLabelProp ?? commonLocaleConfig?.cancelLabel ?? "Cancel";
  const confirmLabel = confirmLabelProp ?? commonLocaleConfig?.confirmLabel ?? "Confirm";
  const timeLabel = timeLabelProp ?? datePickerLocaleConfig?.timeLabel ?? "Time";
  const monthLabels = React.useMemo(() => buildMonthLabels(locale), [locale]);
  const [open, setOpen] = React.useState(false);
  const [pendingDate, setPendingDate] = React.useState<Date | undefined>(value);
  const [displayMonth, setDisplayMonth] = React.useState(() => value ?? new Date());
  const [timeValue, setTimeValue] = React.useState(() => formatTimeValue(value));
  const [view, setView] = React.useState<CalendarView>("days");
  const [yearPageStart, setYearPageStart] = React.useState(() => {
    const y = (value ?? new Date()).getFullYear();
    return y - (y % YEAR_PAGE_SIZE);
  });
  const disabledMatcher = React.useMemo(
    () => buildDisabledMatcher(minDate, maxDate),
    [minDate, maxDate],
  );
  const resolvedDisplayFormat = displayFormat ?? (showTime ? "PPP HH:mm" : "PPP");

  // 打开时把 draft 重置为已提交 value（响应打开事件，不用 effect）。
  // mobile / desktop 两条开合路径都经此函数，保证任一路径打开都归位。
  const handleOpenChange = React.useCallback(
    (next: boolean) => {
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
    },
    [value],
  );

  const handlePrev = React.useCallback(() => {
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
  }, [view]);

  const handleNext = React.useCallback(() => {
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
  }, [view]);

  const handleSelectMonth = React.useCallback((monthIndex: number) => {
    setDisplayMonth((prev) => startOfMonth(setMonth(prev, monthIndex)));
    setView("days");
  }, []);

  const handleSelectYear = React.useCallback((year: number) => {
    setDisplayMonth((prev) => startOfMonth(setYear(prev, year)));
    setView("months");
  }, []);

  const handleConfirm = React.useCallback(() => {
    onChange?.(pendingDate);
    setOpen(false);
  }, [onChange, pendingDate]);

  const handleCancel = React.useCallback(() => {
    setPendingDate(value);
    setOpen(false);
  }, [value]);

  const handleShortcutSelect = React.useCallback(
    (range: DateRange) => {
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
    },
    [onChange, showFooter, showTime, timeValue],
  );

  const handleTimeChange = React.useCallback(
    (nextTime: string) => {
      setTimeValue(nextTime);

      if (showFooter) {
        setPendingDate((prev) => (prev ? applyTimeToDate(prev, nextTime) : prev));
        return;
      }

      if (value) {
        onChange?.(applyTimeToDate(value, nextTime));
      }
    },
    [onChange, showFooter, value],
  );

  const isMobile = useIsMobile();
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
      onClick={isMobile ? () => handleOpenChange(true) : undefined}
    >
      <CalendarIcon className="size-5 shrink-0" />
      {value ? (
        <>
          <span className="flex-1 truncate text-left">
            {format(value, resolvedDisplayFormat, locale ? { locale } : {})}
          </span>
          {onClear && (
            <span
              role="button"
              tabIndex={0}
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

  const panelContent = (
    <>
      {shortcuts && shortcuts.length > 0 && (
        <DatePickerShortcuts
          shortcuts={shortcuts}
          onSelect={handleShortcutSelect}
          isMobile={isMobile}
        />
      )}
      <div className={cn("flex flex-col gap-3 px-6 py-5", isMobile && "items-center")}>
        <DatePickerCalendarHeader
          displayMonth={displayMonth}
          view={view}
          yearPageStart={yearPageStart}
          onPrev={handlePrev}
          onNext={handleNext}
          onClickMonth={() => setView(view === "months" ? "days" : "months")}
          onClickYear={() => setView(view === "years" ? "days" : "years")}
          locale={locale}
        />
        {view === "days" && (
          <Calendar
            mode="single"
            month={displayMonth}
            onMonthChange={setDisplayMonth}
            selected={selectedDate}
            onSelect={(date) => {
              const nextDate = date ? applyTimeToDate(date, timeValue) : undefined;
              if (showFooter) {
                setPendingDate(nextDate);
              } else {
                onChange?.(nextDate);
                if (!showTime) {
                  setOpen(false);
                }
              }
            }}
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
            isMobile={isMobile}
            labels={monthLabels}
          />
        )}
        {view === "years" && (
          <YearGrid
            startYear={yearPageStart}
            currentYear={displayMonth.getFullYear()}
            onSelect={handleSelectYear}
            isMobile={isMobile}
          />
        )}
        {showTime && (
          <DatePickerTimeField value={timeValue} onChange={handleTimeChange} label={timeLabel} />
        )}
      </div>
      {showFooter && (
        <DatePickerFooter
          onCancel={handleCancel}
          onConfirm={handleConfirm}
          confirmDisabled={!pendingDate}
          cancelLabel={cancelLabel}
          confirmLabel={confirmLabel}
          isMobile={isMobile}
        />
      )}
    </>
  );

  if (isMobile) {
    return (
      <>
        {triggerButton}
        <DatePickerMobileOverlay open={open} onClose={handleCancel}>
          {panelContent}
        </DatePickerMobileOverlay>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      <PopoverContent
        className={cn("rounded-container w-auto border-none p-0 shadow-lg", className)}
        align="start"
      >
        <div className="flex">
          {shortcuts && shortcuts.length > 0 && (
            <DatePickerShortcuts shortcuts={shortcuts} onSelect={handleShortcutSelect} />
          )}
          <div className="flex flex-col gap-3 px-6 py-5">
            <DatePickerCalendarHeader
              displayMonth={displayMonth}
              view={view}
              yearPageStart={yearPageStart}
              onPrev={handlePrev}
              onNext={handleNext}
              onClickMonth={() => setView(view === "months" ? "days" : "months")}
              onClickYear={() => setView(view === "years" ? "days" : "years")}
              locale={locale}
            />
            {view === "days" && (
              <Calendar
                mode="single"
                month={displayMonth}
                onMonthChange={setDisplayMonth}
                selected={selectedDate}
                onSelect={(date) => {
                  const nextDate = date ? applyTimeToDate(date, timeValue) : undefined;
                  if (showFooter) {
                    setPendingDate(nextDate);
                  } else {
                    onChange?.(nextDate);
                    if (!showTime) {
                      setOpen(false);
                    }
                  }
                }}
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
              <DatePickerTimeField
                value={timeValue}
                onChange={handleTimeChange}
                label={timeLabel}
              />
            )}
          </div>
        </div>
        {showFooter && (
          <DatePickerFooter
            onCancel={handleCancel}
            onConfirm={handleConfirm}
            confirmDisabled={!pendingDate}
            cancelLabel={cancelLabel}
            confirmLabel={confirmLabel}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

// ---- 日期范围选择 ----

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
  clearable,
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
  cancelLabel: cancelLabelProp,
  confirmLabel: confirmLabelProp,
  startWeekOn,
  locale: localeProp,
  side,
}: DateRangePickerProps) {
  const localeCtx = useLocaleConfig();
  const commonLocaleConfig = localeCtx?.common;
  const datePickerLocaleConfig = localeCtx?.datePicker;
  const locale = localeProp ?? datePickerLocaleConfig?.locale;
  const cancelLabel = cancelLabelProp ?? commonLocaleConfig?.cancelLabel ?? "Cancel";
  const confirmLabel = confirmLabelProp ?? commonLocaleConfig?.confirmLabel ?? "Confirm";
  const monthLabels = React.useMemo(() => buildMonthLabels(locale), [locale]);
  const [open, setOpen] = React.useState(false);
  const [pendingRange, setPendingRange] = React.useState<DateRange | undefined>(value);
  const [displayMonth, setDisplayMonth] = React.useState(() => value?.from ?? new Date());
  const [view, setView] = React.useState<CalendarView>("days");
  const [yearPageStart, setYearPageStart] = React.useState(() => {
    const y = (value?.from ?? new Date()).getFullYear();
    return y - (y % YEAR_PAGE_SIZE);
  });
  const disabledMatcher = React.useMemo(
    () => buildDisabledMatcher(minDate, maxDate),
    [minDate, maxDate],
  );

  // 打开时把 draft 重置为已提交 value（响应打开事件，不用 effect）。
  // mobile / desktop 两条开合路径都经此函数，保证任一路径打开都归位。
  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (next) {
        setPendingRange(value);
        const d = value?.from ?? new Date();
        setDisplayMonth(d);
        setView("days");
        const y = d.getFullYear();
        setYearPageStart(y - (y % YEAR_PAGE_SIZE));
      }
      setOpen(next);
    },
    [value],
  );

  const handlePrev = React.useCallback(() => {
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
  }, [view]);

  const handleNext = React.useCallback(() => {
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
  }, [view]);

  const handleSelectMonth = React.useCallback((monthIndex: number) => {
    setDisplayMonth((prev) => startOfMonth(setMonth(prev, monthIndex)));
    setView("days");
  }, []);

  const handleSelectYear = React.useCallback((year: number) => {
    setDisplayMonth((prev) => startOfMonth(setYear(prev, year)));
    setView("months");
  }, []);

  const handleConfirm = React.useCallback(() => {
    onChange?.(pendingRange);
    setOpen(false);
  }, [onChange, pendingRange]);

  const handleCancel = React.useCallback(() => {
    setPendingRange(value);
    setOpen(false);
  }, [value]);

  const handleShortcutSelect = React.useCallback(
    (range: DateRange) => {
      if (showFooter) {
        setPendingRange(range);
        if (range.from) setDisplayMonth(range.from);
      } else {
        onChange?.(range);
        setOpen(false);
      }
    },
    [onChange, showFooter],
  );

  const isMobile = useIsMobile();
  const selectedRange = showFooter ? pendingRange : value;
  let shouldShowClear = Boolean(onClear);
  if (typeof clearable === "boolean") {
    shouldShowClear = clearable;
  }
  const handleClear = React.useCallback(() => {
    if (onClear) {
      onClear();
      return;
    }
    onChange?.(undefined);
  }, [onChange, onClear]);

  const triggerButton = (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        "border-input rounded-container text-body inline-flex h-10 w-full cursor-pointer items-center gap-2 border px-3 py-[9px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        value?.from ? "text-foreground" : "text-muted-foreground",
        triggerClassName,
      )}
      onClick={isMobile ? () => handleOpenChange(true) : undefined}
    >
      <CalendarIcon className="size-5 shrink-0" />
      {value?.from ? (
        <>
          <span className="flex-1 truncate text-left">
            {format(value.from, displayFormat, locale ? { locale } : {})}
            {value.to &&
              ` ${separator} ${format(value.to, displayFormat, locale ? { locale } : {})}`}
          </span>
          {shouldShowClear && (
            <span
              role="button"
              tabIndex={0}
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

  const panelContent = (
    <>
      {shortcuts && shortcuts.length > 0 && (
        <DatePickerShortcuts
          shortcuts={shortcuts}
          onSelect={handleShortcutSelect}
          isMobile={isMobile}
        />
      )}
      <div className={cn("flex flex-col gap-3 px-6 py-5", isMobile && "items-center")}>
        <DatePickerCalendarHeader
          displayMonth={displayMonth}
          view={view}
          yearPageStart={yearPageStart}
          onPrev={handlePrev}
          onNext={handleNext}
          onClickMonth={() => setView(view === "months" ? "days" : "months")}
          onClickYear={() => setView(view === "years" ? "days" : "years")}
          locale={locale}
        />
        {view === "days" && (
          <Calendar
            mode="range"
            month={displayMonth}
            onMonthChange={setDisplayMonth}
            selected={selectedRange}
            onSelect={(range) => {
              if (showFooter) {
                setPendingRange(range);
              } else {
                onChange?.(range);
              }
            }}
            numberOfMonths={isMobile ? 1 : numberOfMonths}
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
            isMobile={isMobile}
            labels={monthLabels}
          />
        )}
        {view === "years" && (
          <YearGrid
            startYear={yearPageStart}
            currentYear={displayMonth.getFullYear()}
            onSelect={handleSelectYear}
            isMobile={isMobile}
          />
        )}
      </div>
      {showFooter && (
        <DatePickerFooter
          onCancel={handleCancel}
          onConfirm={handleConfirm}
          confirmDisabled={!pendingRange?.from || !pendingRange?.to}
          cancelLabel={cancelLabel}
          confirmLabel={confirmLabel}
          isMobile={isMobile}
        />
      )}
    </>
  );

  if (isMobile) {
    return (
      <>
        {triggerButton}
        <DatePickerMobileOverlay open={open} onClose={handleCancel}>
          {panelContent}
        </DatePickerMobileOverlay>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      <PopoverContent
        className={cn("rounded-container w-auto border-none p-0 shadow-lg", className)}
        align="start"
        {...(side !== undefined && { side })}
      >
        <div className="flex">
          {shortcuts && shortcuts.length > 0 && (
            <DatePickerShortcuts shortcuts={shortcuts} onSelect={handleShortcutSelect} />
          )}
          <div className="flex flex-col gap-3 px-6 py-5">
            <DatePickerCalendarHeader
              displayMonth={displayMonth}
              view={view}
              yearPageStart={yearPageStart}
              onPrev={handlePrev}
              onNext={handleNext}
              onClickMonth={() => setView(view === "months" ? "days" : "months")}
              onClickYear={() => setView(view === "years" ? "days" : "years")}
              locale={locale}
            />
            {view === "days" && (
              <Calendar
                mode="range"
                month={displayMonth}
                onMonthChange={setDisplayMonth}
                selected={selectedRange}
                onSelect={(range) => {
                  if (showFooter) {
                    setPendingRange(range);
                  } else {
                    onChange?.(range);
                  }
                }}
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
          </div>
        </div>
        {showFooter && (
          <DatePickerFooter
            onCancel={handleCancel}
            onConfirm={handleConfirm}
            confirmDisabled={!pendingRange?.from || !pendingRange?.to}
            cancelLabel={cancelLabel}
            confirmLabel={confirmLabel}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

export { DatePicker, DateRangePicker, DatePickerShortcuts, DatePickerFooter };
export type { DatePickerProps, DateRangePickerProps, ShortcutItem, DateRange };
