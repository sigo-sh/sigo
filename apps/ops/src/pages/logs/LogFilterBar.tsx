/**
 * 审计 / 访问日志共用的筛选条（照稿）：人（下拉）、目标（一个查询词，回车或失焦才查）、时间窗（预设或自定义日期区间），
 * 有筛选时给 Clear filters，右侧是条数。默认 = Anyone / 空 / Last 7 days。
 */
import { useState } from "react";

import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import type { OperatorCardWire } from "../../platform/opsApi";
import { OpsIcon } from "../../shell/OpsIcon";
import {
  customRange,
  defaultLogFilter,
  isFiltered,
  LOG_RANGES,
  operatorOptions,
  presetRange,
  type LogFilterState,
  type LogRangeKey,
} from "./logView";

export function LogFilterBar({
  filter,
  operators,
  targetLabel,
  targetPlaceholder,
  count,
  onChange,
}: {
  readonly filter: LogFilterState;
  readonly operators: readonly OperatorCardWire[];
  readonly targetLabel: string;
  readonly targetPlaceholder: string;
  readonly count: string;
  readonly onChange: (next: LogFilterState) => void;
}) {
  // 输入中的草稿；null = 跟随已生效的目标（清空筛选时一起回到空）。
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const target = draft.trim();
    setDraft(null);
    if (target !== filter.target) onChange({ ...filter, target });
  };
  const pickRange = (key: LogRangeKey) =>
    onChange({
      ...filter,
      range:
        key === "custom"
          ? customRange(filter.range.from, filter.range.to)
          : presetRange(key, Date.now()),
    });
  return (
    <div className="px-page-x flex shrink-0 flex-wrap items-center gap-2 pb-3">
      <div className="w-[200px]">
        <Select value={filter.who} onValueChange={(who) => onChange({ ...filter, who })}>
          <SelectTrigger variant="filled" aria-label="Operator" className="h-8.5 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {operatorOptions(operators).map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="w-[320px]">
        <Input
          type="search"
          variant="inside"
          size="md"
          aria-label={targetLabel}
          placeholder={targetPlaceholder}
          leftIcon={<OpsIcon name="search" size={16} strokeWidth={2} />}
          value={draft ?? filter.target}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
          }}
        />
      </div>
      <div className="w-[168px]">
        <Select value={filter.range.key} onValueChange={(key) => pickRange(key as LogRangeKey)}>
          <SelectTrigger variant="filled" aria-label="Time" className="h-8.5 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {LOG_RANGES.map((range) => (
                <SelectItem key={range.key} value={range.key}>
                  {range.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      {filter.range.key === "custom" && (
        <span className="flex items-center gap-1.5">
          <Input
            type="date"
            aria-label="From (UTC)"
            className="w-[150px]"
            value={filter.range.from}
            onChange={(event) =>
              onChange({
                ...filter,
                range: customRange(event.target.value, filter.range.to),
              })
            }
          />
          <span className="text-label text-muted-foreground">to</span>
          <Input
            type="date"
            aria-label="To (UTC)"
            className="w-[150px]"
            value={filter.range.to}
            onChange={(event) =>
              onChange({
                ...filter,
                range: customRange(filter.range.from, event.target.value),
              })
            }
          />
        </span>
      )}
      {isFiltered(filter) && (
        <Button
          type="button"
          variant="ghost"
          size="small"
          onClick={() => {
            setDraft(null);
            onChange(defaultLogFilter(Date.now()));
          }}
        >
          Clear filters
        </Button>
      )}
      <span className="flex-1" />
      <span className="text-label text-muted-foreground whitespace-nowrap">{count}</span>
    </div>
  );
}
