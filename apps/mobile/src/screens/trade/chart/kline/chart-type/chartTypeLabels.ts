// 图表类型的展示名——「图表设置」sheet 的行值与类型选择列表共用，抽出以免组件文件导出非组件。
import { useLingui } from "@lingui/react/macro";

import type { ChartType } from "../chartControls";

export function useChartTypeLabels(): Record<ChartType, string> {
  const { t } = useLingui();
  return {
    bars: t`Bars`,
    candles: t`Candles`,
    hollowCandles: t`Hollow candles`,
    line: t`Line`,
    lineWithMarkers: t`Line with markers`,
    stepLine: t`Step line`,
    area: t`Area`,
    hlcArea: t`HLC area`,
    baseline: t`Baseline`,
    columns: t({ message: "Columns", context: "chart-type" }),
    highLow: t`High-low`,
    heikinAshi: t`Heikin Ashi`,
  };
}
