// 库页状态筛选（SIGLA-2479，与 mobile 同一组过滤项与口径 `skillMatchesLibraryFilter`）：全部 / 已开 / 已关 / 未验证 / 30 天未用，官方组同样受筛选。
import { useLingui } from "@lingui/react/macro";

import type { SkillLibraryFilter } from "@sigla/skills";
import { SKILL_LIBRARY_FILTERS } from "@sigla/skills/shell";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

export function SkillFilterBar({
  value,
  onChange,
}: {
  readonly value: SkillLibraryFilter;
  readonly onChange: (next: SkillLibraryFilter) => void;
}) {
  const { t } = useLingui();
  const labels: Record<SkillLibraryFilter, string> = {
    all: t`All`,
    on: t`On`,
    off: t({ message: "Off", context: "toggle-state" }),
    unverified: t`Unverified`,
    stale: t`Not used in 30 days`,
  };
  return (
    <SegmentedToggleGroup
      type="single"
      value={value}
      aria-label={t`Filter skills`}
      data-testid="bot-skills-status-filter"
      onValueChange={(next) => {
        const found = SKILL_LIBRARY_FILTERS.find((item) => item === next);
        if (found !== undefined) onChange(found);
      }}
    >
      {SKILL_LIBRARY_FILTERS.map((item) => (
        <SegmentedToggleGroupItem key={item} value={item} data-testid={`bot-skills-filter-${item}`}>
          {labels[item]}
        </SegmentedToggleGroupItem>
      ))}
    </SegmentedToggleGroup>
  );
}
