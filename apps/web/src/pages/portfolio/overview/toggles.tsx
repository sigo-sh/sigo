// Portfolio 图表卡头部：左侧指标 tab（与账户活动面板同一套 trade 变体下划线 tab），右侧时间范围分段。
import type { ReactNode } from "react";

import { FlatTabsList } from "@sigla/uikit/ui/flat";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import type { ChartMetric } from "../types";

export function ChartMetricTabs({
  value,
  options,
  onChange,
  extra,
}: {
  readonly value: ChartMetric;
  readonly options: readonly { readonly value: ChartMetric; readonly label: ReactNode }[];
  readonly onChange: (value: ChartMetric) => void;
  /** 头部右侧控件（时间范围分段）：走 trade 变体的 extra 槽，与 tab 同一条底线。 */
  readonly extra: ReactNode;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as ChartMetric)}>
      <FlatTabsList variant="trade" className="px-3" extra={extra}>
        {options.map((option) => (
          <TabsTrigger key={option.value} value={option.value}>
            {option.label}
          </TabsTrigger>
        ))}
      </FlatTabsList>
    </Tabs>
  );
}

/** 稿 `PCSeg size="sm"` 就是 uikit `Tabs variant="secondary" size="sm"`（11px 胶囊分段），直接用档位不另写几何。 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: {
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: ReactNode }[];
  readonly onChange: (value: T) => void;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as T)}>
      <TabsList variant="secondary" size="sm">
        {options.map((option) => (
          <TabsTrigger key={option.value} value={option.value}>
            {option.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
