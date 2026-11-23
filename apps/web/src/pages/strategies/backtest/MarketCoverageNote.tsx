// 回测报告里分钟行情观察点的数据起点（SIG-209 / SIG-211）：脚本引用了 OI / 基差 / 24h 成交额 / 预测资金费率时，按币 × 数据源列出
// 起点；起点晚于回测起点（或还没有归档）时说明这之前相关条件按未知、不成立。起点与「是否晚于」由 strategy 侧给，壳只格式化。
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDate } from "@sigla/shared-kernel";
import type { BacktestRecord, MarketCoverageLine } from "@sigla/strategy";
import { marketCoverageLines } from "@sigla/strategy/shell";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";

const SOURCE_LABELS: Readonly<Record<MarketCoverageLine["source"], MessageDescriptor>> = {
  assetCtx: msg`open interest, basis and 24h volume`,
  predictedFunding: msg`predicted funding`,
};

export function MarketCoverageNote({ record }: { readonly record: BacktestRecord }) {
  const { t, i18n } = useLingui();
  if (record.outcome.status !== "completed") return null;
  const coverage = record.outcome.result.marketObservationCoverage;
  if (coverage === undefined || coverage.length === 0) return null;
  const lines = marketCoverageLines(coverage, record.range.from);
  const partial = lines.some((line) => line.partial);
  return (
    <Alert role="status" data-testid="strategy-backtest-market-coverage">
      <AlertTitle>{partial ? t`Some market data starts later` : t`Market data`}</AlertTitle>
      <AlertDescription>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {lines.map((line) => {
            const what = `${line.coin} ${i18n._(SOURCE_LABELS[line.source])}`;
            return (
              <li key={`${line.coin}:${line.source}`}>
                {line.startedAt === null
                  ? i18n._(msg({ message: `${ph({ what })}: no data yet` }))
                  : i18n._(
                      msg({
                        message: `${ph({ what })}: from ${ph({ date: formatDate(line.startedAt, i18n.locale) })}`,
                      }),
                    )}
              </li>
            );
          })}
        </ul>
        {partial ? (
          <span className="mt-1 block">{t`Before these dates, conditions that use this data count as unknown.`}</span>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
