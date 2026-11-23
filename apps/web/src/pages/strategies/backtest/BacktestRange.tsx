// 回测页左栏的「Range」：1M / 3M / 6M / 1Y / All / Custom，预设档显示按可回测区间推出的实际时段，Custom 选 UTC 日期；下面一行提示这个
// 市场与周期的数据从哪天到哪天（没有历史 / 读不到 / 自选的起点早于数据都写明）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDate } from "@sigla/shared-kernel";
import type { Timeframe } from "@sigla/strategy";
import { readStrategyError } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { DateRangePicker, type DateRange } from "@sigla/uikit/ui/date-picker";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

import { RANGES, type RangeChoice } from "./backtestForm";
import { ConfigSection as Section } from "./ConfigSection";

export function BacktestRange({
  coin,
  interval,
  range,
  onRange,
  custom,
  onCustom,
  available,
  rangeError,
  span,
  cutOff,
}: {
  readonly coin: string;
  readonly interval: Timeframe;
  readonly range: RangeChoice;
  readonly onRange: (range: RangeChoice) => void;
  readonly custom: DateRange | undefined;
  readonly onCustom: (range: DateRange | undefined) => void;
  /** 这个市场与周期能回测的区间；还没拿到为 undefined。 */
  readonly available: { readonly from: number; readonly to: number } | undefined;
  /** 读可回测区间失败的错误；没失败为 null。 */
  readonly rangeError: unknown;
  readonly span: { readonly from: number; readonly to: number } | null;
  readonly cutOff: boolean;
}) {
  const { t, i18n } = useLingui();
  const setRange = onRange;
  const setCustom = onCustom;
  const rangeErrorInfo = readStrategyError(rangeError);
  const rangeHint =
    rangeError !== null
      ? rangeErrorInfo.code === "RANGE_NOT_FOUND"
        ? { tone: "warning" as const, text: t`No history for this market and interval yet.` }
        : { tone: "warning" as const, text: t`Couldn’t load the available period. Try again.` }
      : available === undefined
        ? null
        : cutOff
          ? {
              tone: "warning" as const,
              text: i18n._(
                msg({
                  message: `${ph({ market: `${coin} ${interval}` })} data starts ${ph({ date: formatDate(available.from, i18n.locale) })} · earlier dates cut off`,
                }),
              ),
            }
          : {
              tone: "muted" as const,
              text: i18n._(
                msg({
                  message: `${ph({ market: `${coin} ${interval}` })} data: ${ph({ from: formatDate(available.from, i18n.locale) })} – ${ph({ to: formatDate(available.to, i18n.locale) })} UTC`,
                }),
              ),
            };

  return (
    <Section title={t`Range`}>
      <SegmentedToggleGroup
        type="single"
        value={range}
        onValueChange={(next) => {
          const picked = RANGES.find((item) => item === next);
          if (picked !== undefined) setRange(picked);
        }}
        aria-label={t`Range`}
      >
        {RANGES.map((item) => (
          <SegmentedToggleGroupItem key={item} value={item}>
            {item}
          </SegmentedToggleGroupItem>
        ))}
      </SegmentedToggleGroup>
      {range === "Custom" ? (
        <DateRangePicker
          // 与左栏下拉同高（34），uikit 默认 40
          triggerClassName="h-8.5 rounded-control"
          value={custom}
          onChange={setCustom}
          {...(available === undefined
            ? {}
            : { minDate: new Date(available.from), maxDate: new Date(available.to) })}
        />
      ) : (
        <span className="text-body">
          {span === null
            ? "—"
            : `${formatDate(span.from, i18n.locale)} – ${formatDate(span.to, i18n.locale)}`}
        </span>
      )}
      {rangeHint === null ? null : (
        <span
          className={cn(
            "text-label",
            rangeHint.tone === "warning" ? "text-warning" : "text-muted-foreground",
          )}
          data-testid="strategy-backtest-range-hint"
        >
          {rangeHint.text}
        </span>
      )}
    </Section>
  );
}
