/**
 * OutcomeDetailPage —— 窄屏 `/outcomes/<slug>` 详情视图（SIGLA-1361，官方 ≤1000px 专属页面）。
 *
 * 面包屑 → 标题 → 概率折线图（1h/1D/1W/All）→ Outcomes 列表（结果名 + 24h Vol + Yes%/No% 按钮）
 * → 可折叠 Details（结算规则，同 `OutcomeDetailsDialog` 数据源）。宽屏不会进这里——
 * `OutcomeDetailRoutePage` 已把宽屏 replace 回 `/trade/<slug>`。
 */
import type { ReactElement } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import {
  useOutcomeProbabilityHistory,
  useOutcomeProbabilityWindow,
  type OutcomeBrowseMarket,
  type OutcomeProbabilityLine,
  type OutcomeProbabilityWindow,
  type OutcomeSlot,
} from "@sigla/outcome";
import { outcomeSlotVolume24h, projectOutcomeCard } from "@sigla/outcome/shell";
import { ACTIVE_MARKET_DATA_DEMAND, ratioToPercent } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@sigla/uikit/ui/breadcrumb";
import { Button } from "@sigla/uikit/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sigla/uikit/ui/collapsible";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { useLocalizedPath } from "@/platform/routing/useLocalizedPath";

import { OutcomeIcon } from "./OutcomeBrowseCard";
import { ROW_PALETTE_DOT_COLORS } from "./outcomeCardPalette";
import { chanceText, volumeText } from "./outcomesPageViewModel";

interface OutcomeDetailPageProps {
  readonly market: OutcomeBrowseMarket;
  readonly onOpenOutcome: (slug: string) => void;
  readonly onBackToList: () => void;
}

const CHART_WIDTH = 600;
const CHART_HEIGHT = 160;

function buildPolylinePoints(
  points: OutcomeProbabilityLine["points"],
  minT: number,
  spanT: number,
): string {
  return points
    .map((point) => {
      const x = ((point.t - minT) / spanT) * CHART_WIDTH;
      const pct = Math.min(100, Math.max(0, ratioToPercent(point.probability).toNumber()));
      const y = CHART_HEIGHT - (pct / 100) * CHART_HEIGHT;
      // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display, quote-format-gate/no-manual-quote-rounding -- SVG viewBox 像素坐标，几何值不是金额展示，门管不到这里
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

/**
 * 多线概率折线图（SVG，无新依赖）。数据源 = HL 官方 `candleSnapshot`（close = 该侧隐含概率，
 * 详见 `domain/calculators/outcomeProbabilityHistory.ts` 顶部注释与官方文档引证）。
 */
function OutcomeProbabilityChart({
  lines,
  isLoading,
}: {
  readonly lines: ReadonlyArray<OutcomeProbabilityLine>;
  readonly isLoading: boolean;
}): ReactElement {
  const { t } = useLingui();
  const allPoints = lines.flatMap((line) => line.points);
  if (!isLoading && allPoints.length === 0) {
    return (
      <div className="text-muted-foreground text-label flex h-[160px] items-center justify-center">
        <Trans>No price history yet</Trans>
      </div>
    );
  }

  const minT = allPoints.length > 0 ? Math.min(...allPoints.map((p) => p.t)) : 0;
  const maxT = allPoints.length > 0 ? Math.max(...allPoints.map((p) => p.t)) : 1;
  const spanT = Math.max(1, maxT - minT);

  return (
    <div className="flex flex-col gap-3">
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className={cn("h-[160px] w-full", isLoading && "opacity-50")}
        role="img"
        aria-label={t`Outcome probability history`}
      >
        {lines.map((line, index) => (
          <polyline
            key={line.coin}
            points={buildPolylinePoints(line.points, minT, spanT)}
            fill="none"
            stroke={ROW_PALETTE_DOT_COLORS[index % ROW_PALETTE_DOT_COLORS.length]}
            strokeWidth={2}
          />
        ))}
      </svg>
      <div className="flex flex-wrap gap-3">
        {lines.map((line, index) => {
          const latest = line.points.at(-1);
          return (
            <span key={line.coin} className="text-label flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: ROW_PALETTE_DOT_COLORS[index % ROW_PALETTE_DOT_COLORS.length],
                }}
              />
              <span className="text-foreground font-medium">{line.label}</span>
              <span className="text-muted-foreground tabular-nums">
                {chanceText(latest?.probability)}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

function OutcomeSlotRow({
  slot,
  onOpenOutcome,
}: {
  readonly slot: OutcomeSlot;
  readonly onOpenOutcome: (slug: string) => void;
}): ReactElement {
  const localize = useLocalizedPath();
  const volume24h = outcomeSlotVolume24h(slot);
  const yesSlug = slot.sideSlugs?.[0];
  const noSlug = slot.sideSlugs?.[1];

  return (
    <div className="flex items-center gap-2 py-2">
      <span className="text-foreground text-label min-w-0 flex-1 truncate font-bold">
        {slot.name}
      </span>
      <span className="text-muted-foreground text-label shrink-0 tabular-nums">
        <Trans>{volumeText(volume24h)} 24h Vol</Trans>
      </span>
      <Button
        asChild={yesSlug !== undefined}
        disabled={yesSlug === undefined}
        variant="outline"
        size="small"
        className="border-long/60 text-long hover:bg-long/12 hover:text-long text-label h-8 w-20 shrink-0 bg-transparent px-0 tabular-nums"
      >
        {yesSlug === undefined ? (
          <Trans>Yes {chanceText(slot.yesChance)}</Trans>
        ) : (
          <a
            href={localize(`/trade/${yesSlug}`)}
            onClick={(event) => {
              event.preventDefault();
              onOpenOutcome(yesSlug);
            }}
          >
            <Trans>Yes {chanceText(slot.yesChance)}</Trans>
          </a>
        )}
      </Button>
      <Button
        asChild={noSlug !== undefined}
        disabled={noSlug === undefined}
        variant="outline"
        size="small"
        className="border-short/60 text-short hover:bg-short/12 hover:text-short text-label h-8 w-20 shrink-0 bg-transparent px-0 tabular-nums"
      >
        {noSlug === undefined ? (
          <Trans>No {chanceText(slot.noChance)}</Trans>
        ) : (
          <a
            href={localize(`/trade/${noSlug}`)}
            onClick={(event) => {
              event.preventDefault();
              onOpenOutcome(noSlug);
            }}
          >
            <Trans>No {chanceText(slot.noChance)}</Trans>
          </a>
        )}
      </Button>
    </div>
  );
}

export function OutcomeDetailPage({
  market,
  onOpenOutcome,
  onBackToList,
}: OutcomeDetailPageProps): ReactElement {
  const { t } = useLingui();
  const {
    window: probabilityWindow,
    setWindow: setProbabilityWindow,
    windows: probabilityWindows,
  } = useOutcomeProbabilityWindow("1D");
  const card = projectOutcomeCard(market);

  const categoryLabels: Record<OutcomeBrowseMarket["category"], string> = {
    crypto: t`Crypto`,
    economics: t`Economics`,
    tradfi: t`Tradfi`,
    sports: t`Sports`,
    other: t`Other`,
  };

  const chartLines = market.slots.map((slot) => ({ coin: slot.yesCoin, label: slot.name }));
  const { data: probabilityLines, isLoading: isChartLoading } = useOutcomeProbabilityHistory(
    chartLines,
    probabilityWindow,
    ACTIVE_MARKET_DATA_DEMAND,
  );

  const details = market.settlementDetails;

  return (
    <main className="bg-background min-h-[calc(100vh-var(--app-header-h,0px))] overflow-auto">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-4 px-[22px] py-5 pb-[60px]">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Button
                  type="button"
                  variant="link"
                  onClick={onBackToList}
                  className="text-label h-auto p-0 font-normal"
                >
                  <Trans context="outcome-list">Outcomes</Trans>
                </Button>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{categoryLabels[market.category]}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <div className="flex items-center gap-2.5">
          {card !== null && <OutcomeIcon card={card} />}
          <h1 className="text-foreground text-headline m-0 leading-7 font-extrabold text-pretty">
            {market.name}
          </h1>
        </div>

        <Tabs
          value={probabilityWindow}
          onValueChange={(value) => setProbabilityWindow(value as OutcomeProbabilityWindow)}
        >
          <TabsList variant="secondary" size="sm">
            {probabilityWindows.map((value) => (
              <TabsTrigger key={value} value={value}>
                {value}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <OutcomeProbabilityChart lines={probabilityLines ?? []} isLoading={isChartLoading} />

        <div className="border-border divide-border flex flex-col divide-y border-t">
          {market.slots.map((slot) => (
            <OutcomeSlotRow key={slot.outcomeId} slot={slot} onOpenOutcome={onOpenOutcome} />
          ))}
        </div>

        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="small"
              className="group text-label w-fit gap-1 font-normal"
            >
              <Trans>Details</Trans>
              <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="text-body-lg pt-3">
            {details.kind === "available" ? (
              <div className="flex flex-col gap-3">
                <p className="text-foreground m-0 leading-relaxed">{details.summary}</p>
                {details.rules.length > 0 && (
                  <ol className="m-0 flex list-decimal flex-col gap-2 pl-5">
                    {details.rules.map((rule) => (
                      <li key={rule.label} className="text-foreground leading-relaxed">
                        {rule.description}
                      </li>
                    ))}
                  </ol>
                )}
                {details.conclusion !== undefined && (
                  <p className="text-foreground m-0 leading-relaxed font-medium">
                    {details.conclusion}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground m-0 leading-relaxed">
                <Trans>Settlement details are unavailable for this market.</Trans>
              </p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </main>
  );
}
