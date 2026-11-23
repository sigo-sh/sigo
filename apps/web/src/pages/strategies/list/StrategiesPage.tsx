// 策略首页（SIGLA-1881，稿 `web-strategies`）——`/{locale}/strategies`，左栏 Bot 下方的 Strategies 进入。策略脚本归所有者、
// 不属于任何 Bot（ADR-0224），但新建只走 Bot（AI 写）或官方模板：页头主按钮拉起 Bot。
// 版式：休眠横幅 → 运行表现 → My strategies 表 → 官方模板；一条策略都没有时换成空态（引导 + 模板）。2026-11-18 策略 UI 评审
// 第 1 批：休眠横幅不放 ⓘ，那句说明直接写成第二行；本页 ⓘ 只留运行表现的口径与模板两个。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { Bot, Pause } from "lucide-react";

import { useBots } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useCustomObservations,
  useResumeDormantDeployments,
  useStrategies,
  useStrategyQuota,
  useStrategyTemplates,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { dormantPausedCount, observationLibraryHasUpdate } from "@sigla/strategy/shell";
import { PageHeader } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";
import { InfoTip } from "@/platform/strategy/StrategyBadges";

import { StrategyErrorView, StrategyGuestView, StrategyLoadingView } from "../StrategyChrome";
import { StrategySummary } from "./StrategySummary";
import { StrategyTable } from "./StrategyTable";
import { TemplateGrid } from "./TemplateGrid";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function NewWithBot() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant="primary" leftIcon={<Bot aria-hidden="true" />}>
      <Link to="/$locale/bot" params={{ locale }} data-testid="strategy-new-with-bot">
        {t`New with Bot`}
      </Link>
    </Button>
  );
}

/** 观察点库入口（SIG-211）：页头次按钮；有策略能更新到新版观察点时带一个 warning 点。 */
function ObservationsLink({ session }: { readonly session: StrategyOwnerSession }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const observations = useCustomObservations(session, DEMAND);
  const items = observations.data ?? [];
  // 2026-11-23 策略稿裁决 #4：库为空（还没有自定义观察点）时不出入口，没加载到也不出
  if (items.length === 0) return null;
  const hasUpdate = observationLibraryHasUpdate(items);
  return (
    <Button asChild variant="secondary">
      <Link
        to="/$locale/strategies/observations"
        params={{ locale }}
        aria-label={hasUpdate ? t`Observations, update available` : t`Observations`}
        data-testid="strategy-observations"
      >
        {t`Observations`}
        {hasUpdate ? (
          <span aria-hidden="true" className="bg-warning size-1.5 rounded-full" />
        ) : null}
      </Link>
    </Button>
  );
}

export function StrategiesPage() {
  const { t } = useLingui();
  const { session } = useBotOwnerSession();
  const openLogin = useOpenLoginDialog();
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="strategies-page">
      <div className="bg-card sticky top-0 z-5">
        <PageHeader
          title={t`Strategies`}
          actions={
            session ? (
              <div className="flex items-center gap-2">
                <ObservationsLink session={session} />
                <NewWithBot />
              </div>
            ) : null
          }
        />
      </div>
      {session === undefined ? (
        <StrategyLoadingView />
      ) : session === null ? (
        <StrategyGuestView onLogin={() => openLogin()} />
      ) : (
        <StrategiesContent session={session} />
      )}
    </main>
  );
}

function DormantBanner({
  count,
  session,
}: {
  readonly count: number;
  readonly session: StrategyOwnerSession;
}) {
  const { t, i18n } = useLingui();
  const resume = useResumeDormantDeployments(session);
  return (
    <div
      role="status"
      data-testid="strategy-dormant-banner"
      className="rounded-container bg-warning/12 flex items-center gap-3 py-3 pr-3 pl-4"
    >
      <Pause className="text-warning size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body text-warning font-medium">
          {count === 1
            ? t`1 paper deployment paused`
            : i18n._(msg({ message: `${ph({ count })} paper deployments paused` }))}
        </span>
        <span className="text-muted-foreground text-label">{t`Paused after 30 days without opening Sigla. Positions and exit orders kept running.`}</span>
      </span>
      <Button variant="primary" loading={resume.isPending} onClick={() => resume.mutate()}>
        {t`Resume all`}
      </Button>
    </div>
  );
}

function StrategiesContent({ session }: { readonly session: StrategyOwnerSession }) {
  const { t } = useLingui();
  const { bot: botParam } = useSearch({ from: "/$locale/strategies" });
  const strategies = useStrategies(session, DEMAND);
  const quota = useStrategyQuota(session, DEMAND);
  const templates = useStrategyTemplates(session, DEMAND);
  const bots = useBots(session, DEMAND);
  const botsById = new Map((bots.data ?? []).map((bot) => [bot.botId, bot]));
  const templateList = templates.data ?? [];
  const dormant = dormantPausedCount(strategies.data?.scripts ?? []);

  if (strategies.isError && strategies.data === undefined) {
    return <StrategyErrorView onRetry={() => void strategies.refetch()} />;
  }
  if (strategies.data === undefined) {
    return (
      <div
        className="mx-auto flex w-full max-w-[1080px] flex-col gap-8 px-6 pt-6 pb-12"
        data-testid="strategies-loading"
      >
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }
  const { scripts, summary } = strategies.data;

  if (scripts.length === 0) {
    return (
      <div
        className="mx-auto flex w-full max-w-[880px] flex-col gap-10 px-6 pt-24 pb-12"
        data-testid="strategies-empty"
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <h1 className="text-display-sm m-0 font-semibold tracking-tight">{t`Let a script trade for you`}</h1>
          <p className="text-muted-foreground text-body-lg m-0 flex items-center gap-1.5">
            {t`Describe your rules and your bot writes the strategy.`}
            <InfoTip
              label={t`How strategies work`}
              title={t`How it works`}
              align="center"
              points={[
                t`Backtest it on Hyperliquid history, then paper trade it.`,
                t`It follows its rules at every candle close, with no model calls.`,
                t`Up to 100 backtests a day and 10 active deployments.`,
              ]}
            />
          </p>
          <div className="mt-2">
            <NewWithBot />
          </div>
        </div>
        <TemplateGrid
          session={session}
          templates={templateList}
          title={t`Or start from a template`}
          primary
        />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-8 px-6 pt-6 pb-12">
      {dormant > 0 ? <DormantBanner count={dormant} session={session} /> : null}
      <StrategySummary summary={summary} quota={quota.data} />
      <StrategyTable
        items={scripts}
        bots={botsById}
        templates={templateList}
        {...(botParam === undefined ? {} : { initialBotId: botParam })}
      />
      <TemplateGrid
        session={session}
        templates={templateList}
        title={t`Templates`}
        primary={false}
      />
    </div>
  );
}
