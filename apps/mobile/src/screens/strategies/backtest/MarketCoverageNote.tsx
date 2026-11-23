// 回测报告里分钟行情观察点的数据起点（SIG-209 / SIG-213，同 web）：脚本引用了 OI / 基差 / 24h 成交额 / 预测资金费率时，按币 × 数据源
// 列出起点；起点晚于回测起点（或还没有归档）时说明这之前相关条件按未知、不成立。起点与「是否晚于」由 strategy 侧给，壳只格式化。
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDate } from "@sigla/shared-kernel";
import type { BacktestRecord, MarketCoverageLine } from "@sigla/strategy";
import { marketCoverageLines } from "@sigla/strategy/shell";

import { Callout } from "../../../ui";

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
  const text = lines.map((line) => {
    const what = `${line.coin} ${i18n._(SOURCE_LABELS[line.source])}`;
    return line.startedAt === null
      ? i18n._(msg({ message: `${ph({ what })}: no data yet` }))
      : i18n._(
          msg({
            message: `${ph({ what })}: from ${ph({ date: formatDate(line.startedAt, i18n.locale) })}`,
          }),
        );
  });
  return (
    <Callout
      tone={partial ? "warning" : "neutral"}
      title={partial ? t`Some market data starts later` : t`Market data`}
      className="mt-[16px]"
      testID="strategy-backtest-market-coverage"
    >
      {[
        ...text,
        ...(partial
          ? [t`Before these dates, conditions that use this data count as unknown.`]
          : []),
      ].join("\n")}
    </Callout>
  );
}
