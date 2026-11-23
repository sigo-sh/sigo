// 回测卡的样本内 / 样本外一行（SIG-198）：按时间切的前 70% 与后 30% 各自的收益，过拟合提示用 warning 色小字。
// 两段与提示都照抄 tool 结果的 `sampleComparison`，壳里不重算；旧卡缺省、收盘点不够为 null 时整块不出。
import { useLingui } from "@lingui/react/macro";

import type { StrategyBacktestCard } from "@sigla/agent-tooling";
import { formatPercent } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";

import { signedFigure } from "./signedFigure";

function SampleReturn({ label, value }: { label: string; value: string | null }) {
  const figure = value === null ? null : signedFigure(formatPercent(value, 2), "%");
  return (
    <span>
      <span className="text-muted-foreground">{`${label} `}</span>
      <span className={cn("font-medium", figure?.className)}>{figure?.text ?? "—"}</span>
    </span>
  );
}

export function BotBacktestSampleSplit({ card }: { card: StrategyBacktestCard }) {
  const { t } = useLingui();
  const split = card.sampleComparison;
  if (split === null || split === undefined) return null;
  const warnings = [
    split.warnings.outOfSampleDegradation ? t`Weaker in the latest 30%` : null,
    split.warnings.tooManyParameters ? t`Few trades for its parameters` : null,
  ].filter((warning) => warning !== null);
  return (
    <span className="text-label flex flex-col gap-0.5 leading-4">
      <span className="flex flex-wrap gap-x-3">
        <SampleReturn label={t`Earlier 70%`} value={split.inSample.totalReturnPct} />
        <SampleReturn label={t`Latest 30%`} value={split.outOfSample.totalReturnPct} />
      </span>
      {warnings.length === 0 ? null : <span className="text-warning">{warnings.join(" · ")}</span>}
    </span>
  );
}
