/**
 * ProbabilityChartLegend — 3–4 条线时的顶部图例（色点 + 名字 + 当前 %）。
 *
 * 官方形态实测：**不可勾选**（DOM 是纯 div、cursor:auto、无 onclick）——是**活的读数面板**而非控件，
 * hover 时数字跟随十字线变化（`values` 由父层在 hover 时传入 hover 值、否则传末点值）。
 */
import type { ReactElement } from "react";
import type BigNumber from "bignumber.js";

import type { ProbabilitySeries } from "@sigla/prediction";
import { formatChancePercent } from "@sigla/prediction/shell";

interface LegendSeries extends ProbabilitySeries {
  readonly color: string;
}

interface ProbabilityChartLegendProps {
  readonly series: readonly LegendSeries[];
  /** tokenId → 当前显示概率（hover 中 = 十字线处读数；否则 = 末点）。 */
  readonly values: ReadonlyMap<string, BigNumber>;
}

export function ProbabilityChartLegend({
  series,
  values,
}: ProbabilityChartLegendProps): ReactElement {
  return (
    /* `shrink-0`：兄弟 SVG 是 `flex-1`，图例不该被它挤扁（ADR-0065 A-17）。 */
    <div className="flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-1">
      {series.map((entry) => {
        const value = values.get(entry.tokenId) ?? entry.latest;
        return (
          <div key={entry.tokenId} className="flex items-center gap-1.5 whitespace-nowrap">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
            {/* 🔴 钉 `leading`：不钉的话走 preflight `line-height:1.5` = **18.75px**，
                亚像素也是跳（A-15 的同一个坑）。19 是 `CHART_BOX_HEIGHT` 的组成项之一。 */}
            <span className="text-muted-foreground text-label leading-[19px]">
              {entry.label}
              <span className="text-foreground ml-1 font-mono font-semibold tabular-nums">
                {formatChancePercent(value)}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
