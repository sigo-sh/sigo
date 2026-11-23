// 图表 metric 标签（展示派生用；与已删除的伪造 CHART_META headline/series 分离）。
import type { ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { ChartMetric } from "../types";

export const CHART_LABELS: Record<ChartMetric, ReactNode> = {
  value: <Trans>Account Value</Trans>,
  pnl: <Trans>PNL</Trans>,
  "perps-pnl": <Trans>Perps PnL</Trans>,
};
