// 策略页侧栏（SIGLA-1881，稿 `web-strategy`；2026-11-18 策略 UI 评审试点改版）：两块都是 uikit Panel + ListRow（行即入口、行间
// 不画线、悬停 fill-3）。版本：新的在前，先列 5 个，写明谁存的；点行 = 打开代码弹窗（当前版本看代码，旧版本与当前版本对比），
// 不再每行挂 Compare 按钮；源码还没到 / 没取到时行不可点（同 ⋯ → View code）。回测：最近的几次，标题 = 收益 + 最大回撤，描述 = 市场与
// 区间（数据不够、区间被截短的标 truncated），尾部 = 时间与版本；失败写人话，错误码留在回测报告里；时间写相对时间（同一天的几次
// 分得开，同对话里的策略抽屉）；「New backtest」开回测页。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { BotView } from "@sigla/bot";
import { formatDate, formatDateTime, formatPercent } from "@sigla/shared-kernel";
import type { BacktestRecord, StrategyVersionSummary } from "@sigla/strategy";
import { backtestFailureLabel, savedByLabel } from "@sigla/strategy/shell";
import { ListRow, Panel } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";

import { LastSpan } from "@/platform/strategy/StrategyBadges";
import { relativeWhen } from "@/platform/strategy/strategyCopy";
import { backtestLine, marketLabel, pnlTone, signedPct } from "@/platform/strategy/strategyDisplay";

/** 版本列表默认列几个（新的在前）。 */
const VERSIONS_SHOWN = 5;
/** 回测列表最多列几次。 */
const BACKTESTS_SHOWN = 5;

/** 尾部两行：上主下次（text-3）。 */
function Stacked({ top, bottom }: { readonly top: string; readonly bottom: string | null }) {
  return (
    <span className="flex flex-col items-end gap-0.5">
      {top}
      {bottom === null ? null : <span className="text-text-3">{bottom}</span>}
    </span>
  );
}

export function VersionsPanel({
  versions,
  bots,
  disabled,
  onOpen,
}: {
  /** 先旧后新。 */
  readonly versions: readonly StrategyVersionSummary[];
  readonly bots: ReadonlyMap<string, BotView>;
  /** 当前版本的源码还没到 / 没取到：代码弹窗开不了，行不可点。 */
  readonly disabled: boolean;
  /** 点了某个版本（当前版本 = 看代码，旧版本 = 与当前版本对比）。 */
  readonly onOpen: (version: StrategyVersionSummary) => void;
}) {
  const { t, i18n } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const newestFirst = [...versions].reverse();
  const shown = expanded ? newestFirst : newestFirst.slice(0, VERSIONS_SHOWN);
  const hidden = newestFirst.length - VERSIONS_SHOWN;
  const currentNumber = newestFirst[0]?.number ?? 0;
  const botName = (botId: string) => bots.get(botId)?.name ?? null;
  const savedBy = (version: StrategyVersionSummary) => {
    const label = savedByLabel(version.provenance, botName);
    return "bot" in label
      ? i18n._(msg({ message: `Saved by ${ph({ name: label.bot })}` }))
      : i18n._(label);
  };
  return (
    <Panel
      flush
      data-testid="strategy-versions"
      title={t`Versions`}
      actions={<span className="text-muted-foreground text-label">{newestFirst.length}</span>}
    >
      <div className="flex flex-col gap-0.5 p-1">
        {shown.map((version, index) => {
          const current = index === 0;
          return (
            <ListRow
              key={version.id}
              asChild
              // 原生 button 默认文字居中，行内容要左对齐；不可点时不响应悬停
              className="text-left disabled:pointer-events-none disabled:opacity-50"
              leading={<span className="text-body w-6 font-semibold">{`v${version.number}`}</span>}
              title={savedBy(version)}
              description={formatDateTime(version.createdAt, i18n.locale)}
              trailing={
                current ? (
                  <Badge variant="secondary" className="text-muted-foreground border-transparent">
                    {t({ message: "Current", context: "version-badge" })}
                  </Badge>
                ) : undefined
              }
            >
              {/* eslint-disable-next-line no-restricted-syntax -- ListRow asChild 要一个空的可点元素承接整行样式（见 ListRow 注释）；uikit Button 自带高度与内边距，会和行样式打架 */}
              <button
                type="button"
                aria-label={
                  current
                    ? i18n._(msg({ message: `View v${ph({ current: version.number })} code` }))
                    : i18n._(
                        msg({
                          message: `Compare v${ph({ base: version.number })} with v${ph({ current: currentNumber })}`,
                        }),
                      )
                }
                disabled={disabled}
                onClick={() => onOpen(version)}
                data-testid="strategy-version-row"
              />
            </ListRow>
          );
        })}
        {hidden > 0 ? (
          <Button
            variant="ghost"
            size="small"
            className="text-muted-foreground w-full"
            onClick={() => setExpanded(!expanded)}
            data-testid="strategy-versions-toggle"
          >
            {expanded ? (
              t`Show fewer`
            ) : (
              <Plural value={hidden} one="Show # earlier version" other="Show # earlier versions" />
            )}
          </Button>
        ) : null}
      </div>
    </Panel>
  );
}

function BacktestRow({
  scriptId,
  record,
  versionNumber,
}: {
  readonly scriptId: string;
  readonly record: BacktestRecord;
  readonly versionNumber: number | null;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const line = backtestLine(record);
  const { config, outcome } = record;
  const span =
    line.kind === "completed" ? (
      <LastSpan range={line.range} />
    ) : (
      formatDate(record.requestedRange.from, i18n.locale)
    );
  return (
    <ListRow
      asChild
      title={
        line.kind === "completed" ? (
          <>
            <span className={pnlTone(line.returnPct)}>{signedPct(line.returnPct)}</span>
            {outcome.status === "completed" ? (
              <span className="text-muted-foreground ml-2 font-normal">
                {i18n._(
                  msg({
                    message: `Max DD ${ph({ dd: `${formatPercent(outcome.result.summary.maxDrawdownPct, 2)}%` })}`,
                  }),
                )}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <span className="text-destructive">{t`Failed`}</span>
            <span className="text-muted-foreground ml-2 font-normal">
              {i18n._(backtestFailureLabel(line.code))}
            </span>
          </>
        )
      }
      description={
        <>
          {`${marketLabel(config)} · `}
          {span}
          {record.truncated ? ` · ${t`truncated`}` : null}
        </>
      }
      trailing={
        <Stacked
          top={relativeWhen(record.createdAt, i18n.locale)}
          bottom={versionNumber === null ? null : `v${versionNumber}`}
        />
      }
    >
      <Link
        to="/$locale/strategies/$scriptId/backtest"
        params={{ locale, scriptId }}
        search={{ id: record.id }}
        data-testid="strategy-backtest-row"
      />
    </ListRow>
  );
}

export function BacktestsPanel({
  scriptId,
  backtests,
  versions,
  latestVersionId,
}: {
  readonly scriptId: string;
  /** 新的在前。 */
  readonly backtests: readonly BacktestRecord[];
  readonly versions: readonly StrategyVersionSummary[];
  readonly latestVersionId: string | null;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const versionNumber = (versionId: string) =>
    versions.find((version) => version.id === versionId)?.number ?? null;
  return (
    <Panel
      flush
      data-testid="strategy-backtests"
      title={t`Backtests`}
      actions={
        <Button asChild variant="ghost" size="small">
          <Link
            to="/$locale/strategies/$scriptId/backtest"
            params={{ locale, scriptId }}
            search={latestVersionId === null ? {} : { version: latestVersionId }}
            data-testid="strategy-new-backtest"
          >
            {t`New backtest`}
          </Link>
        </Button>
      }
    >
      {backtests.length === 0 ? (
        <p className="text-muted-foreground text-label p-panel-p m-0">{t`No backtests yet.`}</p>
      ) : (
        <div className="flex flex-col gap-0.5 p-1">
          {backtests.slice(0, BACKTESTS_SHOWN).map((record) => (
            <BacktestRow
              key={record.id}
              scriptId={scriptId}
              record={record}
              versionNumber={versionNumber(record.versionId)}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}
