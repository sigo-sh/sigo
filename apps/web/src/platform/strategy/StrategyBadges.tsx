// 策略面共用的小件（SIGLA-1881；SIGLA-2190 从 `pages/strategies/StrategyChrome` 挪到 platform，Bot 检查栏的 Strategies 页签也用）：
// ⓘ 说明、模式徽标（Live primary 淡底 / Paper 中性底）、部署状态点、迷你权益曲线、回测跨度。说明一律收进 ⓘ（大佬 2026-11-09：页面上不铺大段
// 说明）。
import { Plural, useLingui } from "@lingui/react/macro";
import { Info } from "lucide-react";

import type { DeploymentMode, RunCurvePoint, TimeRange } from "@sigla/strategy";
import { backtestSpanOf } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipDescription,
  TooltipTitle,
  TooltipTrigger,
} from "@sigla/uikit/ui/tooltip";

import { equitySparkline, type RunStatus, type SparklineGeometry } from "./strategyDisplay";

/** 标题后的 ⓘ：hover / focus 看说明（标题 + 几条要点）。 */
export function InfoTip({
  label,
  title,
  points,
  align = "start",
}: {
  /** 读屏用的名字（「About …」）。 */
  readonly label: string;
  readonly title: string;
  readonly points: readonly string[];
  readonly align?: "start" | "center" | "end";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          aria-label={label}
          className="text-muted-foreground hover:text-foreground size-auto cursor-help rounded-none p-0 hover:bg-transparent"
        >
          <Info className="size-3.5" aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align={align} arrowPadding={10}>
        <TooltipTitle>{title}</TooltipTitle>
        {points.map((point) => (
          <TooltipDescription key={point}>{point}</TooltipDescription>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * 模式徽标（uikit Badge，两壳同一套，2026-11-18 策略 UI 评审）：Live = primary 淡底（真钱，同 mobile Tag accent），
 * Paper = fill-2 中性底 + muted 字（模拟资金，同 mobile Tag neutral）。
 */
export function ModeBadge({ mode }: { readonly mode: DeploymentMode }) {
  const { t } = useLingui();
  return mode === "live" ? (
    <Badge color="brand">{t`Live`}</Badge>
  ) : (
    <Badge variant="secondary" className="text-muted-foreground border-transparent">
      {t`Paper`}
    </Badge>
  );
}

/** 状态点：运行中 success、暂停中 warning、已停止 text-3。 */
export function StatusDot({ status }: { readonly status: RunStatus["kind"] }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        status === "running" ? "bg-success" : status === "paused" ? "bg-warning" : "bg-text-3",
      )}
    />
  );
}

const SPARK_GEOMETRY: SparklineGeometry = { width: 96, height: 28 };

/** 迷你权益曲线：虚线 = 初始资金；末点低于它画 short 色。画不出走势时给一条短横。缺省 96×28，Bot 检查栏用 64×20。 */
export function EquitySpark({
  points,
  base,
  label,
  geometry = SPARK_GEOMETRY,
}: {
  readonly points: readonly Pick<RunCurvePoint, "equity">[];
  readonly base: string;
  readonly label: string;
  readonly geometry?: SparklineGeometry;
}) {
  const spark = equitySparkline(points, base, geometry);
  if (spark === null) return <span className="text-text-3 text-label">—</span>;
  return (
    <svg
      width={geometry.width}
      height={geometry.height}
      viewBox={`0 0 ${geometry.width} ${geometry.height}`}
      role="img"
      aria-label={label}
      className="overflow-visible"
    >
      <path
        d={spark.base}
        fill="none"
        className="stroke-border"
        strokeWidth={1}
        strokeDasharray="2 3"
      />
      <path
        d={spark.line}
        fill="none"
        className={spark.down ? "stroke-short" : "stroke-long"}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 回测跨度「Last 1 year」：年 / 月 / 天，整句按复数规则出（策略页回测列表与对话里的策略抽屉共用）。 */
export function LastSpan({ range }: { readonly range: TimeRange }) {
  const { unit, count } = backtestSpanOf(range);
  if (unit === "year") return <Plural value={count} one="Last # year" other="Last # years" />;
  if (unit === "month") return <Plural value={count} one="Last # month" other="Last # months" />;
  return <Plural value={count} one="Last # day" other="Last # days" />;
}
