// 详情页统计条（照稿 pred-detail.jsx 的 stat strip）：Volume / Liquidity / Ends / Comments 四格。
import { useLingui } from "@lingui/react/macro";

import type { PredictionDetailView } from "@sigla/prediction";
import { formatEndDate } from "@sigla/prediction/shell";
import { withThousands } from "@sigla/shared-kernel";

import { compactUsd } from "../../../platform/format/compactUsd";
import { Card, Stat } from "../../../ui";

export function DetailStatStrip({ view, locale }: { view: PredictionDetailView; locale: string }) {
  const { t } = useLingui();
  return (
    <Card testID="prediction-detail-stats" className="flex-row gap-2">
      <Stat className="min-w-0 flex-1" label={t`Volume`} value={compactUsd(view.volume)} />
      <Stat className="min-w-0 flex-1" label={t`Liquidity`} value={compactUsd(view.liquidity)} />
      <Stat
        className="min-w-0 flex-1"
        label={t`Ends`}
        value={formatEndDate(view.endDateIso, locale) ?? "—"}
      />
      <Stat
        className="min-w-0 flex-1"
        label={t`Comments`}
        // 评论数是计数不是金额（不走 compactUsd 的 `$` 档），分组符跟数字格式偏好（ADR-0168）。
        value={withThousands(String(view.commentCount))}
      />
    </Card>
  );
}
