// 回测页（SIGLA-1881，钉稿 `web-strategy-backtest` @1794276884-2826）——`/{locale}/strategies/{scriptId}/backtest?id=&version=`。
// 左栏运行配置、右栏报告同页。`?id` 打开某次回测：表单沿用它的版本、配置与请求区间（原样重跑命中复用、不计额度）；`?version` 新开：
// 沿用这个版本最近一次回测的配置，没有就用默认。跑完把地址换成 `?id=<新回测>`（replace，不留历史）。运行配置不属于版本，改它不产生
// 新版本。这页不开部署、不露实盘入口（spec §11.9）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";

import { useBots } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useBacktest,
  useBacktestDetails,
  useBacktestHistory,
  useStrategy,
  useStrategyVersion,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { PageHeader } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";

import { StrategyErrorView, StrategyGuestView, StrategyLoadingView } from "../StrategyChrome";
import { BacktestConfig, type RunningSummary } from "./BacktestConfig";
import { BacktestEmpty, BacktestFailed, BacktestResult, BacktestRunning } from "./BacktestReport";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function BackToStrategy({ scriptId, name }: { readonly scriptId: string; readonly name: string }) {
  const { i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant="ghost" size="small" iconOnly>
      <Link
        to="/$locale/strategies/$scriptId"
        params={{ locale, scriptId }}
        aria-label={i18n._(msg({ message: `Back to ${ph({ name })}` }))}
        title={name}
      >
        <ChevronLeft aria-hidden="true" />
      </Link>
    </Button>
  );
}

export function BacktestPage() {
  const { t } = useLingui();
  const { scriptId } = useParams({ from: "/$locale/strategies_/$scriptId_/backtest" });
  const { session } = useBotOwnerSession();
  const openLogin = useOpenLoginDialog();
  return (
    <main
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      data-testid="strategy-backtest-page"
    >
      {session === undefined || session === null ? (
        <>
          <div className="bg-card sticky top-0 z-5">
            <PageHeader
              leading={<BackToStrategy scriptId={scriptId} name="" />}
              title={t`Backtest`}
            />
          </div>
          {session === undefined ? (
            <StrategyLoadingView />
          ) : (
            <StrategyGuestView onLogin={() => openLogin()} />
          )}
        </>
      ) : (
        <BacktestBody session={session} scriptId={scriptId} />
      )}
    </main>
  );
}

function BacktestBody({
  session,
  scriptId,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
}) {
  const { t } = useLingui();
  const search = useSearch({ from: "/$locale/strategies_/$scriptId_/backtest" });
  const navigate = useNavigate({ from: "/$locale/strategies/$scriptId/backtest" });
  const strategy = useStrategy(session, scriptId, DEMAND);
  const bots = useBots(session, DEMAND);
  const record = useBacktest(session, search.id ?? "", DEMAND);
  const completed = record.data?.outcome.status === "completed";
  const failed = record.data?.outcome.status === "failed";
  const details = useBacktestDetails(session, completed ? (search.id ?? "") : "", DEMAND);
  const latestVersion = strategy.data?.versions.at(-1) ?? null;
  const versionId = record.data?.versionId ?? search.version ?? latestVersion?.id ?? "";
  const versionHistory = useBacktestHistory(session, scriptId, { versionId }, DEMAND);
  const source = useStrategyVersion(session, failed ? versionId : "", DEMAND);
  const [running, setRunning] = useState<RunningSummary | null>(null);
  /** 本次会话里跑出来、命中复用的那次回测 id。 */
  const [reusedId, setReusedId] = useState<string | null>(null);

  if (strategy.data === undefined) {
    return (
      <>
        <div className="bg-card sticky top-0 z-5">
          <PageHeader
            leading={<BackToStrategy scriptId={scriptId} name="" />}
            title={t`Backtest`}
          />
        </div>
        {strategy.isError ? (
          <StrategyErrorView onRetry={() => void strategy.refetch()} />
        ) : (
          <StrategyLoadingView />
        )}
      </>
    );
  }
  const detail = strategy.data;
  const name = detail.script.name;
  const versionNumber = detail.versions.find((version) => version.id === versionId)?.number ?? null;
  const bot =
    detail.bot === null
      ? null
      : (bots.data?.find((item) => item.botId === detail.bot?.botId) ?? null);
  // 表单要等「沿用哪份配置」定下来再初始化：打开某次回测等那条记录，新开等这个版本的回测历史
  const prefillReady =
    search.id === undefined
      ? versionHistory.data !== undefined || versionHistory.isError
      : record.data !== undefined || record.isError;
  const last =
    record.data?.config ??
    versionHistory.data?.pages[0]?.items[0]?.config ??
    detail.runConfigs.at(-1)?.config ??
    null;

  return (
    <>
      <div className="bg-card sticky top-0 z-5">
        <PageHeader
          leading={<BackToStrategy scriptId={scriptId} name={name} />}
          title={t`Backtest`}
          subtitle={name}
        />
      </div>
      <div className="grid grid-cols-[340px_minmax(0,1fr)] items-start gap-4 px-6 pt-4 pb-8">
        {prefillReady && versionId !== "" ? (
          <BacktestConfig
            key={`${versionId}:${search.id ?? "new"}`}
            session={session}
            versions={detail.versions}
            versionId={versionId}
            onVersionChange={(next) => void navigate({ search: { version: next }, replace: true })}
            last={last}
            initialRange={record.data?.requestedRange ?? null}
            onRunning={setRunning}
            onDone={(backtestId, reused) => {
              setRunning(null);
              setReusedId(reused ? backtestId : null);
              void navigate({ search: { id: backtestId }, replace: true });
            }}
          />
        ) : (
          <Skeleton className="h-150" />
        )}
        <div className="flex min-w-0 flex-col gap-4">
          {running !== null ? (
            <BacktestRunning summary={running} />
          ) : search.id === undefined ? (
            <BacktestEmpty />
          ) : record.data === undefined ? (
            record.isError ? (
              <StrategyErrorView onRetry={() => void record.refetch()} />
            ) : (
              <Skeleton className="h-150" />
            )
          ) : failed ? (
            <BacktestFailed
              record={record.data}
              source={source.data?.source ?? null}
              versionNumber={versionNumber}
              scriptId={scriptId}
              botId={bot?.botId ?? null}
              scriptName={name}
            />
          ) : (
            <BacktestResult
              record={record.data}
              details={details.data}
              versionNumber={versionNumber}
              reused={reusedId === search.id}
            />
          )}
        </div>
      </div>
    </>
  );
}
