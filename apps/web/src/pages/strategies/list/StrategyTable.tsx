// 「My strategies」表（稿 `web-strategies`，SIGLA-2177；2026-11-18 策略 UI 评审第 1 批，同策略页试点）：uikit Panel 里一条策略一行
//（行即入口、行间不画线、悬停 fill-3），不再逐个部署列子行。名字 · 描述 · 出处与版本（Morning Brief · v7 / 模板名 · v2）；状态 = 模式
// 徽标 + 圆点 + 一句（Running / Paused / 1 running · 1 paused，只有一个暂停的部署时下一行写原因）；迷你权益曲线与收益都取同一个模式
//（有实盘看实盘，否则看模拟）；没在跑的写 Not running，收益位写「Backtest +x%」整句 muted、不按涨跌上色（不是真钱）。
// 筛选：Bot（全部 / 某个 Bot / 模板建的，Bot 检查栏 See all 带 ?bot= 进来）× 运行（All / Running）。
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, FileText, LayoutGrid } from "lucide-react";

import type { BotView } from "@sigla/bot";
import type {
  BotFilter,
  BotFilterOption,
  OfficialTemplateListing,
  RunFilter,
  RunTally,
  StrategyListItem,
} from "@sigla/strategy";
import { PAUSE_REASON, runTally, strategyListFilterView } from "@sigla/strategy/shell";
import { cn, Panel } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

import { BotAvatar } from "@/platform/bot/BotAvatar";
import { EquitySpark, ModeBadge, StatusDot } from "@/platform/strategy/StrategyBadges";
import {
  backtestLine,
  pnlTone,
  runStatus,
  signedPct,
  signedQuote,
} from "@/platform/strategy/strategyDisplay";

const COLS = "grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_104px_128px_14px]";

type BotLookup = ReadonlyMap<string, BotView>;

function BotFilterMenu({
  options,
  bots,
  value,
  valueKey,
  onChange,
}: {
  readonly options: readonly BotFilterOption[];
  readonly bots: BotLookup;
  readonly value: BotFilter;
  readonly valueKey: string;
  readonly onChange: (filter: BotFilter) => void;
}) {
  const { t } = useLingui();
  const labelOf = (filter: BotFilter) =>
    filter.kind === "all"
      ? t`All bots`
      : filter.kind === "template"
        ? t`From template`
        : (bots.get(filter.botId)?.name ?? t`Deleted bot`);
  const iconOf = (filter: BotFilter, size: number) => {
    if (filter.kind === "all")
      return <LayoutGrid className="text-muted-foreground size-4" aria-hidden="true" />;
    if (filter.kind === "template")
      return <FileText className="text-muted-foreground size-4" aria-hidden="true" />;
    const bot = bots.get(filter.botId);
    return bot === undefined ? null : <BotAvatar avatar={bot.avatar} size={size} />;
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="small"
          data-testid="strategy-bot-filter"
          className="gap-1.5"
        >
          {value.kind === "bot" ? iconOf(value, 16) : null}
          {labelOf(value)}
          <ChevronDown className="text-muted-foreground size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-58" aria-label={t`Filter by bot`}>
        <DropdownMenuRadioGroup
          value={valueKey}
          onValueChange={(key) => {
            const option = options.find((item) => item.key === key);
            if (option !== undefined) onChange(option.filter);
          }}
        >
          {options.map(({ filter, count, key }) => (
            <DropdownMenuRadioItem key={key} value={key} className="gap-2.5">
              {iconOf(filter, 18)}
              <span className="min-w-0 flex-1 truncate">{labelOf(filter)}</span>
              <span className="text-muted-foreground text-label">{count}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 出处与版本一行：建它的 Bot（模板建的写模板名）· 最新版本号。 */
function Attribution({
  item,
  bots,
  templates,
}: {
  readonly item: StrategyListItem;
  readonly bots: BotLookup;
  readonly templates: readonly OfficialTemplateListing[];
}) {
  const { t } = useLingui();
  const version = item.latestVersion === null ? null : `v${item.latestVersion.number}`;
  const join = (source: string) => (version === null ? source : `${source} · ${version}`);
  if (item.bot !== null) {
    const bot = bots.get(item.bot.botId);
    return (
      <span className="text-muted-foreground text-caption mt-0.5 flex min-w-0 items-center gap-1.5">
        {bot === undefined ? null : <BotAvatar avatar={bot.avatar} size={16} />}
        <span className="truncate">{join(bot?.name ?? t`Deleted bot`)}</span>
      </span>
    );
  }
  if (item.templateId !== null) {
    const name =
      templates.find((template) => template.id === item.templateId)?.name ?? item.templateId;
    return (
      <span className="text-muted-foreground text-caption mt-0.5 flex min-w-0 items-center gap-1.5">
        <FileText className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{join(name)}</span>
      </span>
    );
  }
  return version === null ? null : (
    <span className="text-muted-foreground text-caption mt-0.5">{version}</span>
  );
}

/** 在跑 / 暂停的部署合成一句：全在跑 = Running，全暂停 = Paused（只有一个时带原因），混着 = 「1 running · 1 paused」。 */
function runSummary(i18n: I18n, item: StrategyListItem, { running, paused }: RunTally) {
  const [first] = item.activeRuns;
  const only =
    item.activeRuns.length === 1 && first !== undefined ? runStatus(first.deployment) : undefined;
  return {
    allPaused: running === 0,
    title:
      paused === 0
        ? i18n._(msg`Running`)
        : running === 0
          ? i18n._(msg`Paused`)
          : i18n._(msg({ message: `${ph({ running })} running · ${ph({ paused })} paused` })),
    reason:
      only?.kind === "paused" && only.reason !== null ? i18n._(PAUSE_REASON[only.reason]) : null,
  };
}

function StatusCell({ item }: { readonly item: StrategyListItem }) {
  const { t, i18n } = useLingui();
  const tally = runTally(item.activeRuns);
  if (tally.active === 0) {
    return <span className="text-text-3 text-body">{t`Not running`}</span>;
  }
  const line = runSummary(i18n, item, tally);
  // 模式徽标：实盘在前，同一模式只标一次
  const modes = (["live", "paper"] as const).filter((mode) => tally[mode]);
  return (
    <>
      <span
        className={cn(
          "text-body flex min-w-0 items-center gap-2",
          line.allPaused && "text-warning",
        )}
      >
        {modes.map((mode) => (
          <ModeBadge key={mode} mode={mode} />
        ))}
        <StatusDot status={line.allPaused ? "paused" : "running"} />
        <span className="truncate">{line.title}</span>
      </span>
      {line.reason === null ? null : (
        <span className="text-muted-foreground text-label truncate">{line.reason}</span>
      )}
    </>
  );
}

function ReturnCell({ item }: { readonly item: StrategyListItem }) {
  const { t, i18n } = useLingui();
  const run = item.performance.live ?? item.performance.paper;
  const tally = runTally(item.activeRuns);
  // 实盘与模拟都在跑时收益取实盘，带个 Live 徽标说明是哪一个（只有一种模式时状态格已写明）
  const both = item.performance.live !== null && tally.paper;
  if (tally.active > 0 && run !== null) {
    return (
      <>
        <span className="flex items-center gap-1.5">
          {both ? <ModeBadge mode="live" /> : null}
          <span className={cn("text-body font-medium", pnlTone(run.returnPct))}>
            {signedPct(run.returnPct)}
          </span>
        </span>
        <span className={cn("text-label", pnlTone(run.netPnl))}>
          {`${signedQuote(run.netPnl)} USDC`}
        </span>
      </>
    );
  }
  // 没在跑：写最近一次回测，整句 muted（回测不是真钱，亏的也不标红）
  const backtest = item.latestBacktest === null ? null : backtestLine(item.latestBacktest);
  return (
    <span className="text-muted-foreground text-label whitespace-nowrap">
      {backtest === null
        ? "—"
        : backtest.kind === "completed"
          ? i18n._(msg({ message: `Backtest ${ph({ ret: signedPct(backtest.returnPct) })}` }))
          : t`Backtest failed`}
    </span>
  );
}

function StrategyRow({
  item,
  bots,
  templates,
}: {
  readonly item: StrategyListItem;
  readonly bots: BotLookup;
  readonly templates: readonly OfficialTemplateListing[];
}) {
  const { i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const live = item.performance.live !== null;
  const curve = item.performance.live ?? item.performance.paper;
  return (
    <Link
      to="/$locale/strategies/$scriptId"
      params={{ locale, scriptId: item.script.id }}
      role="row"
      aria-label={i18n._(msg({ message: `Open ${ph({ name: item.script.name })}` }))}
      data-testid="strategy-row"
      className={cn(
        "hover:bg-fill-3 rounded-control grid min-h-16 items-center gap-4 px-3 py-2 transition-colors",
        COLS,
      )}
    >
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body truncate font-medium">{item.script.name}</span>
        {item.script.description === "" ? null : (
          <span className="text-muted-foreground text-label truncate">
            {item.script.description}
          </span>
        )}
        <Attribution item={item} bots={bots} templates={templates} />
      </span>
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <StatusCell item={item} />
      </span>
      <span role="cell" className="flex items-center">
        {curve === null || item.activeRuns.length === 0 ? (
          <span className="text-text-3 text-label">—</span>
        ) : (
          <EquitySpark
            points={curve.curve}
            base={curve.capital}
            label={
              live
                ? i18n._(
                    msg({ message: `Live equity, ${ph({ ret: signedPct(curve.returnPct) })}` }),
                  )
                : i18n._(
                    msg({ message: `Paper equity, ${ph({ ret: signedPct(curve.returnPct) })}` }),
                  )
            }
          />
        )}
      </span>
      <span role="cell" className="flex min-w-0 flex-col items-end gap-0.5">
        <ReturnCell item={item} />
      </span>
      <ChevronRight className="text-text-3 size-3.5" aria-hidden="true" />
    </Link>
  );
}

export function StrategyTable({
  items,
  bots,
  templates,
  initialBotId,
}: {
  readonly items: readonly StrategyListItem[];
  readonly bots: BotLookup;
  readonly templates: readonly OfficialTemplateListing[];
  /** 进来时先按这个 Bot 筛（Bot 检查栏的 See all，SIGLA-2190）。 */
  readonly initialBotId?: string;
}) {
  const { t } = useLingui();
  const [botFilter, setBotFilter] = useState<BotFilter>(
    initialBotId === undefined ? { kind: "all" } : { kind: "bot", botId: initialBotId },
  );
  const [runFilter, setRunFilter] = useState<RunFilter>("all");
  // 筛到的 Bot 已经不在列表里（它的策略都删了 / 换了账户）就回到全部
  const {
    bot,
    botKey,
    botOptions,
    ofBot,
    visible,
    runCounts: counts,
  } = strategyListFilterView(items, botFilter, runFilter);
  const runOptions: readonly { readonly value: RunFilter; readonly label: string }[] = [
    { value: "all", label: t`All` },
    { value: "running", label: t`Running` },
  ];
  const noMatch =
    ofBot.length === 0
      ? t`No strategies from this bot yet.`
      : t`Nothing is running. Open a strategy to start paper trading.`;
  return (
    <Panel
      flush
      data-testid="strategy-table"
      title={t`My strategies`}
      actions={
        <>
          <BotFilterMenu
            options={botOptions}
            bots={bots}
            value={bot}
            valueKey={botKey}
            onChange={setBotFilter}
          />
          <SegmentedToggleGroup
            type="single"
            value={runFilter}
            onValueChange={(value) => {
              const option = runOptions.find((item) => item.value === value);
              if (option !== undefined) setRunFilter(option.value);
            }}
            aria-label={t`Show strategies`}
          >
            {runOptions.map((option) => (
              <SegmentedToggleGroupItem
                key={option.value}
                value={option.value}
                className="text-label h-7 gap-1.5 px-3 font-medium data-[state=on]:font-medium"
              >
                {option.label}
                <span className="text-muted-foreground font-normal">{counts[option.value]}</span>
              </SegmentedToggleGroupItem>
            ))}
          </SegmentedToggleGroup>
        </>
      }
    >
      <div role="table" aria-label={t`My strategies`} className="flex flex-col p-1 pb-1.5">
        <div
          role="row"
          className={cn(
            "text-muted-foreground text-caption grid h-8 items-center gap-4 px-3",
            COLS,
          )}
        >
          <span role="columnheader">{t`Strategy`}</span>
          <span role="columnheader">{t`Status`}</span>
          <span role="columnheader">{t`Equity`}</span>
          <span role="columnheader" className="text-right">{t`Return`}</span>
          <span />
        </div>
        {visible.map((item) => (
          <StrategyRow key={item.script.id} item={item} bots={bots} templates={templates} />
        ))}
        {visible.length === 0 ? (
          <div className="text-muted-foreground text-body flex h-24 items-center justify-center px-4 text-center">
            {noMatch}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
