import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { LeaderboardOrdering, LeaderboardSortKey } from "@sigla/leaderboard";
import { nextLeaderboardOrdering } from "@sigla/leaderboard/shell";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

export const PNL_MESSAGE = msg({ message: "PNL ({windowLabel})" });
export const ROI_MESSAGE = msg({ message: "ROI ({windowLabel})" });
export const VOLUME_MESSAGE = msg({ message: "Volume ({windowLabel})" });
const SORT_OPTION_MESSAGE = msg({ message: "{0}: {1}" });

interface LeaderboardCardSortProps {
  readonly ordering: LeaderboardOrdering;
  readonly onSort: (key: LeaderboardSortKey) => void;
  readonly windowLabel: string;
}

export function LeaderboardCardSort({ ordering, onSort, windowLabel }: LeaderboardCardSortProps) {
  const { i18n, t } = useLingui();
  const fields = [
    { key: "accountValue", label: t`Account Value` },
    {
      key: "pnl",
      label: i18n._(PNL_MESSAGE.id, { windowLabel }, PNL_MESSAGE),
    },
    {
      key: "roi",
      label: i18n._(ROI_MESSAGE.id, { windowLabel }, ROI_MESSAGE),
    },
    {
      key: "volume",
      label: i18n._(VOLUME_MESSAGE.id, { windowLabel }, VOLUME_MESSAGE),
    },
  ] as const;
  const directions = [
    { direction: "asc", label: t`Ascending` },
    { direction: "desc", label: t`Descending` },
  ] as const;
  const options = fields.flatMap((field) =>
    directions.map((direction) => ({
      key: field.key,
      direction: direction.direction,
      value: `${field.key}:${direction.direction}`,
      label: i18n._(
        SORT_OPTION_MESSAGE.id,
        { 0: field.label, 1: direction.label },
        SORT_OPTION_MESSAGE,
      ),
    })),
  );
  const value = `${ordering.key}:${ordering.direction}`;
  return (
    <Select
      value={value}
      onValueChange={(selectedValue) => {
        const selected = options.find((option) => option.value === selectedValue);
        if (selected === undefined || selectedValue === value) return;
        // 复用既有排序 owner 的换列/翻转契约，不另存卡片排序状态。
        const next = nextLeaderboardOrdering(ordering, selected.key);
        onSort(selected.key);
        if (next.direction !== selected.direction) onSort(selected.key);
      }}
    >
      <SelectTrigger aria-label={t`Sort`} variant="bordered" className="w-full sm:w-auto">
        <SelectValue>{options.find((option) => option.value === value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectContent disableMobileSheet>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
