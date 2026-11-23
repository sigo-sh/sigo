import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatChanceValue } from "@sigla/prediction/shell";
import { ratioToPercent } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";

interface ProbGaugeProps {
  /** Yes（或 Up）隐含概率 ∈ 0..1。几何用 `toNumber()`（渲染边界），数字串走 BigNumber 格式化。 */
  readonly chance: BigNumber;
  /** 弧下方那行小字，缺省 `chance`；updown 卡按稿传 `Up`。 */
  readonly caption?: ReactNode;
  /** `updown` = 涨跌二分色（无中间档）；缺省走三档语义色。 */
  readonly tone?: "updown";
  readonly size?: number;
}

/** 进度弧短于这个比例就不画——`strokeLinecap="round"` 会把 0 画成一个圆点，读起来像 1%。 */
const MIN_VISIBLE_RATIO = 0.004;

/**
 * 概率 → 语义色类。默认三档（Yes chance ≥50 / ≥25 警示 / 其余 No chance 更高）——
 * 该档是 Yes/No 二元结果的置信度，恒定不随冷暖轴翻转，走 `outcome-yes`/`outcome-no`
 * （ADR-0139 §10）；`updown` 是真实价格方向，两档涨跌色仍走 `long`/`short`。
 */
function toneClass(ratio: number, tone: ProbGaugeProps["tone"]): string {
  if (tone === "updown") return ratio >= 0.5 ? "text-long" : "text-short";
  if (ratio >= 0.5) return "text-outcome-yes";
  return ratio >= 0.25 ? "text-warning" : "text-outcome-no";
}

/**
 * ProbGauge — 半环 chance gauge（照 mockup `pc/prediction-pc.jsx` 的 `ProbGauge` 还原）。
 * 弧宽 / 半径 / 字号全部随 `size` 缩放，轨道走 `border`、进度走语义色。
 */
export function ProbGauge({ chance, caption, tone, size = 56 }: ProbGaugeProps): ReactElement {
  const ratio = Math.max(0, Math.min(1, chance.toNumber()));
  const strokeWidth = Math.max(3.5, size * 0.072);
  const radius = (size - strokeWidth) / 2;
  const center = size / 2;
  const height = Math.round(size * 0.72);
  const path = `M ${center - radius} ${center} A ${radius} ${radius} 0 0 1 ${center + radius} ${center}`;

  return (
    <div className="relative shrink-0" style={{ width: size, height }}>
      <svg
        width={size}
        height={height}
        viewBox={`0 0 ${size} ${height}`}
        className={cn("block", toneClass(ratio, tone))}
      >
        <path
          d={path}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          className="stroke-border"
        />
        {ratio > MIN_VISIBLE_RATIO && (
          <path
            d={path}
            fill="none"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${ratioToPercent(ratio).toString()} 100`}
            className="stroke-current"
            data-testid="prob-gauge-progress"
          />
        )}
      </svg>
      <div
        className="absolute inset-x-0 flex flex-col items-center gap-px"
        style={{ top: size * 0.235 }}
      >
        {/* 实时刷新的数字（binary 卡走 WS）→ 保留 tabular-nums 防左右抖，稿的比例数字看不出差别 */}
        <span
          className="text-foreground flex items-baseline leading-none font-bold tracking-[-0.035em] tabular-nums"
          style={{ fontSize: size * 0.28 }}
        >
          {formatChanceValue(chance)}
          <span className="text-caption font-bold">%</span>
        </span>
        <span
          className="text-muted-foreground leading-none font-medium"
          style={{ fontSize: Math.max(8.5, size * 0.15) }}
        >
          {/* 默认值写在这里而非解构默认参数——JSX 当默认参数会让 React Compiler 整个组件放弃 memo */}
          {caption ?? <Trans>chance</Trans>}
        </span>
      </div>
    </div>
  );
}
