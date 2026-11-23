// 部署页（SIGLA-1882，钉稿 `web-deployment` @1794276884-2826）——`/{locale}/strategies/{scriptId}/deployments/{deploymentId}`。
// 模拟与实盘同一屏（模式创建时定死）：页头（返回 · 策略名 · 模式 · 状态 · 市场 · 暂停 / 恢复 / 停止 · ⋯ 静音 / 换版本）→ 主列：出处一行
//（版本 · 谁什么时候启动的）→ 状态横幅（实盘仓位偏差时换成偏差卡）→ 账户四格 → 权益曲线 → Performance → 活动（Trades / Fills / Events，
// 引擎更新在 Events 里）；侧栏：Setup（运行配置 + 费用与资金费）。2026-11-18 策略 UI 评审第 1 批改版，容器统一 uikit Panel / StatTile。
// Web 不做实盘的恢复、换版本、「按交易所仓位继续」（spec §11.7）：点了给「去手机上做」弹窗，从不调
// 写接口；暂停 / 停止 / 静音两种模式都能做，恢复 / 换版本只给模拟。不露任何实盘入口（spec §11.9）。地址里的策略 id 与部署不符时
// 换到正确地址（replace）。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Navigate, useParams } from "@tanstack/react-router";

import { useBots, type BotView } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDeployment,
  useDeploymentPerformance,
  useStrategy,
  useStrategyVersion,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { deploymentStandingOf, nextCandleCloseOf, ruleNameOf } from "@sigla/strategy/shell";
import { PageHeader } from "@sigla/uikit";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";

import { StrategyErrorView, StrategyGuestView, StrategyLoadingView } from "../StrategyChrome";
import { DeploymentActivity, type ActivityTab } from "./DeploymentActivity";
import { DeploymentAside } from "./DeploymentAside";
import { DriftSection, StatusBannerCard } from "./DeploymentBanner";
import { lastErrorBarTime, statusBanner } from "./deploymentCopy";
import { DeploymentDialogHost, type DeploymentDialog } from "./DeploymentDialogs";
import { BackToStrategy, DeploymentHeader, StartedByStrip } from "./DeploymentHeader";
import { AccountCards, EquityCard } from "./DeploymentOverview";
import { PerformanceCard } from "./DeploymentPerformance";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;
const ROUTE = "/$locale/strategies_/$scriptId_/deployments/$deploymentId";
/** 活动区的锚点（横幅「See errors」滚过去）。 */
const ACTIVITY_ANCHOR = "deployment-activity";

function PlaceholderHeader({ scriptId }: { readonly scriptId: string }) {
  const { t } = useLingui();
  return (
    <div className="bg-card sticky top-0 z-5">
      <PageHeader leading={<BackToStrategy scriptId={scriptId} />} title={t`Deployment`} />
    </div>
  );
}

export function DeploymentPage() {
  const { scriptId, deploymentId } = useParams({ from: ROUTE });
  const { session } = useBotOwnerSession();
  const openLogin = useOpenLoginDialog();
  return (
    <main
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      data-testid="strategy-deployment-page"
    >
      {session === undefined || session === null ? (
        <>
          <PlaceholderHeader scriptId={scriptId} />
          {session === undefined ? (
            <StrategyLoadingView />
          ) : (
            <StrategyGuestView onLogin={() => openLogin()} />
          )}
        </>
      ) : (
        <DeploymentBody session={session} scriptId={scriptId} deploymentId={deploymentId} />
      )}
    </main>
  );
}

function DeploymentBody({
  session,
  scriptId,
  deploymentId,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly deploymentId: string;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const view = useDeployment(session, deploymentId, DEMAND);
  const strategy = useStrategy(session, scriptId, DEMAND);
  const bots = useBots(session, DEMAND);
  // Trades 页签的笔数；与 Performance 卡同一个查询（React Query 去重）
  const performance = useDeploymentPerformance(session, deploymentId, DEMAND);
  // Events 的「Rule alert」行按当前版本的规则找规则名（2026-11-23 策略稿裁决 #11）
  const version = useStrategyVersion(session, view.data?.deployment.versionId ?? "", DEMAND);
  const [now] = useState(() => Date.now());
  const [dialog, setDialog] = useState<DeploymentDialog | null>(null);
  const [tab, setTab] = useState<ActivityTab>("trades");
  const loaded = view.data;
  const standing = deploymentStandingOf(
    loaded === undefined
      ? null
      : {
          initialCapital: loaded.deployment.config.initialCapital,
          equity: loaded.account.equity,
          peakEquity: loaded.deployment.peakEquity,
          maxDrawdownPct: loaded.deployment.maxDrawdownPct,
        },
  );
  // 连续出错暂停的横幅：出错那根的收盘 = 它的开盘对齐后的下一个收盘
  const lastErrorClose = nextCandleCloseOf(
    loaded?.deployment.config.interval ?? null,
    loaded === undefined ? null : lastErrorBarTime(loaded.events),
  );

  if (view.data === undefined || standing === null) {
    return (
      <>
        <PlaceholderHeader scriptId={scriptId} />
        {view.isError ? (
          <StrategyErrorView
            title={t`Couldn’t load this deployment`}
            onRetry={() => void view.refetch()}
          />
        ) : (
          <StrategyLoadingView />
        )}
      </>
    );
  }
  const { deployment, account, events, engineUpgrades } = view.data;
  if (deployment.scriptId !== scriptId) {
    return (
      <Navigate
        to="/$locale/strategies/$scriptId/deployments/$deploymentId"
        params={{ locale, scriptId: deployment.scriptId, deploymentId }}
        replace
      />
    );
  }

  const live = deployment.mode === "live";
  const versions = strategy.data?.versions ?? [];
  // 策略删掉后（软删）策略详情回 404：名字与当前版本号退回部署详情自带的那份（SIG-189）
  const numberOf = (versionId: string) =>
    versions.find((version) => version.id === versionId)?.number ??
    (versionId === deployment.versionId ? view.data.versionNumber : undefined);
  const versionNumber = numberOf(deployment.versionId) ?? null;
  const versionLabel = (versionId: string) => {
    const number = numberOf(versionId);
    return number === undefined ? "—" : `v${number}`;
  };
  const name = strategy.data?.script.name ?? view.data.scriptName ?? null;
  const ruleName = (ruleId: string) => ruleNameOf(version.data?.definition, ruleId);
  const botsById =
    bots.data === undefined
      ? null
      : new Map<string, BotView>(bots.data.map((bot) => [bot.botId, bot]));
  const drift = live && deployment.status === "paused" && deployment.pauseReason === "drift";
  const banner = drift ? null : statusBanner(i18n, deployment, events, lastErrorClose);
  const openStop = () => setDialog({ kind: "stop" });
  const seeErrors = () => {
    setTab("events");
    document
      .getElementById(ACTIVITY_ANCHOR)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <>
      <div className="bg-card sticky top-0 z-5">
        <DeploymentHeader
          session={session}
          deployment={deployment}
          name={name}
          onPause={() => setDialog({ kind: "pause" })}
          onResume={() =>
            setDialog(live ? { kind: "phone", action: "resume" } : { kind: "resume" })
          }
          onSwitchVersion={() =>
            setDialog(live ? { kind: "phone", action: "switch" } : { kind: "switch" })
          }
          onStop={openStop}
        />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_300px] items-start gap-4 px-6 pt-4 pb-8">
        <div className="flex min-w-0 flex-col gap-4">
          <StartedByStrip deployment={deployment} versionNumber={versionNumber} bots={botsById} />
          {drift ? (
            <DriftSection deployment={deployment} events={events} onStop={openStop} />
          ) : null}
          {banner === null ? null : (
            <StatusBannerCard
              banner={banner}
              coin={deployment.config.coin}
              onSeeErrors={seeErrors}
            />
          )}
          <AccountCards deployment={deployment} account={account} standing={standing} />
          <EquityCard
            session={session}
            deployment={deployment}
            account={account}
            standing={standing}
          />
          <PerformanceCard session={session} deployment={deployment} standing={standing} />
          <DeploymentActivity
            anchorId={ACTIVITY_ANCHOR}
            session={session}
            deployment={deployment}
            events={events}
            engineUpgrades={engineUpgrades}
            tradeCount={performance.data?.stats.tradeCount ?? null}
            versionLabel={versionLabel}
            ruleName={ruleName}
            tab={tab}
            onTabChange={setTab}
          />
        </div>
        <DeploymentAside deployment={deployment} account={account} standing={standing} now={now} />
      </div>
      <DeploymentDialogHost
        dialog={dialog}
        onDialogChange={setDialog}
        session={session}
        deployment={deployment}
        account={account}
        name={name ?? t`this deployment`}
        versions={versions}
        versionNumber={versionNumber}
      />
    </>
  );
}
