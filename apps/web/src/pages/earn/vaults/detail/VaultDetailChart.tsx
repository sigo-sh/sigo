import type { ReactElement } from "react";
import { useLingui } from "@lingui/react/macro";
import {
  CartesianGrid,
  Line,
  LineChart,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";

import { safeBN } from "@sigla/shared-kernel";
import { ChartContainer, type ChartConfig } from "@sigla/uikit/ui/chart";
import type { VaultHistoryPoint } from "@sigla/vaults";

import {
  formatVaultAxisValue,
  formatVaultChartTooltip,
  getVaultChartAxis,
  roundVaultChartCoordinate,
} from "./vaultChartFormat";

const CHART_CONFIG = {} satisfies ChartConfig;

function VaultChartTooltip({
  active,
  payload,
  locale,
}: {
  readonly active?: TooltipContentProps<number, string>["active"];
  readonly payload?: TooltipContentProps<number, string>["payload"];
  readonly locale: string;
}): ReactElement | null {
  const point: unknown = payload?.[0]?.payload;
  if (
    !active ||
    typeof point !== "object" ||
    point === null ||
    !("timestamp" in point) ||
    !("value" in point) ||
    typeof point.timestamp !== "number" ||
    typeof point.value !== "string"
  )
    return null;
  return (
    <div
      role="tooltip"
      className="border-overlay-ring bg-popover text-popover-foreground shadow-overlay rounded-container text-label border px-2.5 py-2 whitespace-nowrap"
    >
      {formatVaultChartTooltip({ timestamp: point.timestamp, value: point.value }, locale)}
    </div>
  );
}

export function VaultDetailChart({
  points,
}: {
  readonly points: readonly VaultHistoryPoint[];
}): ReactElement {
  const { i18n, t } = useLingui();
  const axis = getVaultChartAxis(points.map((point) => point.value));
  const lower = safeBN(axis.domain[0]);
  // 先平移再交给 Recharts，避免大额窄跨度丢点；轴和悬浮读数仍取原始金额字符串。
  const data = points.map((point) => ({
    ...point,
    plotValue: roundVaultChartCoordinate(point.value).minus(lower).toNumber(),
  }));
  const ticks = axis.ticks.map((value) => safeBN(value).minus(lower).toNumber());
  const domain: [number, number] = [0, safeBN(axis.domain[1]).minus(lower).toNumber()];
  const width = Math.max(...axis.ticks.map((value) => formatVaultAxisValue(value).length)) * 7 + 16;
  return (
    <ChartContainer
      data-testid="vault-detail-chart"
      role="group"
      aria-label={t`Vault chart`}
      config={CHART_CONFIG}
      className="aspect-auto h-full min-h-[260px] w-full touch-pan-y"
    >
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 8, left: 0 }} accessibilityLayer>
        <CartesianGrid vertical={false} strokeDasharray="4 8" />
        <XAxis dataKey="timestamp" hide />
        <YAxis
          dataKey="plotValue"
          domain={domain}
          ticks={ticks}
          interval={0}
          tickFormatter={(_value: number, index: number) => {
            const value = axis.ticks[index];
            return value === undefined ? "" : formatVaultAxisValue(value);
          }}
          width={width}
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
        />
        <Tooltip
          content={<VaultChartTooltip locale={i18n.locale} />}
          cursor={{ stroke: "var(--muted-foreground)", strokeOpacity: 0.55, strokeWidth: 1 }}
          isAnimationActive={false}
        />
        <Line
          dataKey="plotValue"
          type="step"
          stroke="var(--foreground)"
          strokeWidth={2}
          dot={false}
          activeDot={{
            r: 4,
            fill: "var(--foreground)",
            stroke: "var(--background)",
            strokeWidth: 1,
          }}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  );
}
