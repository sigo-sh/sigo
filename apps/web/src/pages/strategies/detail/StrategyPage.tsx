// 策略详情（SIGLA-1881，钉稿 `web-strategy` @1794276884-2826；2026-11-18 策略 UI 评审试点改版）——`/{locale}/strategies/{scriptId}`，
// 策略列表的行进入。版式：页头（返回 · 名字 · Edit with AI / Run backtest / Paper trade / ⋯ → View code）→ 出处行 → 主列 Running
// performance + How it trades，侧栏 Versions + Backtests（容器统一 uikit Panel）。普通用户不读代码：页面不展示代码，⋯ → View code 打开代码弹窗（查看 / 编辑 / 对比）。说明一律收进 ⓘ。
// 「Edit with AI」回到创建它的 Bot、预填一句带策略名的草稿（Bot 侧还没有「策略附件」，同 mobile）；没有 Bot 就去 Bot 首页。
// Paper trade（原名 Deploy）只开模拟部署；实盘只在手机上开（spec §11.7），M2 开放前也不露实盘入口（spec §11.9）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Bot, ChevronLeft, Code2, LineChart, MoreHorizontal, Pencil, Trash2 } from "lucide-react";

import { useBots, type BotView } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useBacktestHistory,
  useStrategy,
  useStrategyTemplates,
  useStrategyVersion,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
} from "@sigla/strategy";
import { runTally, strategyRulesOf } from "@sigla/strategy/shell";
import { PageHeader } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";
import { StartDeploymentDialog } from "@/platform/strategy/StartDeploymentDialog";

import { StrategyErrorView, StrategyGuestView, StrategyLoadingView } from "../StrategyChrome";
import { CodeDialog, type CodeDialogMode } from "./CodeDialog";
import { RunningPerformance } from "./RunningPerformance";
import { DeleteStrategyDialog, RenameStrategyDialog } from "./StrategyManageDialogs";
import { CreatedByStrip, HowItTrades } from "./StrategyOverview";
import { BacktestsPanel, VersionsPanel } from "./StrategySidePanels";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function BackToStrategies() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant="ghost" size="small" iconOnly>
      <Link
        to="/$locale/strategies"
        params={{ locale }}
        aria-label={t`Back to strategies`}
        title={t`Strategies`}
      >
        <ChevronLeft aria-hidden="true" />
      </Link>
    </Button>
  );
}

export function StrategyPage() {
  const { t } = useLingui();
  const { scriptId } = useParams({ from: "/$locale/strategies_/$scriptId" });
  const { session } = useBotOwnerSession();
  const openLogin = useOpenLoginDialog();
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="strategy-page">
      {session === undefined || session === null ? (
        <>
          <div className="bg-card sticky top-0 z-5">
            <PageHeader leading={<BackToStrategies />} title={t`Strategy`} />
          </div>
          {session === undefined ? (
            <StrategyLoadingView />
          ) : (
            <StrategyGuestView onLogin={() => openLogin()} />
          )}
        </>
      ) : (
        <StrategyBody session={session} scriptId={scriptId} />
      )}
    </main>
  );
}

function StrategyBody({
  session,
  scriptId,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const strategy = useStrategy(session, scriptId, DEMAND);
  const bots = useBots(session, DEMAND);
  const templates = useStrategyTemplates(session, DEMAND);
  const history = useBacktestHistory(session, scriptId, {}, DEMAND);
  const latestVersion = strategy.data?.versions.at(-1) ?? null;
  const source = useStrategyVersion(session, latestVersion?.id ?? "", DEMAND);
  const [code, setCode] = useState<CodeDialogMode | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [manage, setManage] = useState<"rename" | "delete" | null>(null);
  const botsById = new Map<string, BotView>((bots.data ?? []).map((bot) => [bot.botId, bot]));

  if (strategy.data === undefined) {
    return (
      <>
        <div className="bg-card sticky top-0 z-5">
          <PageHeader leading={<BackToStrategies />} title={t`Strategy`} />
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
  const { script } = detail;
  const backtests = history.data?.pages.flatMap((page) => page.items) ?? [];
  const latestBacktest = backtests[0] ?? null;
  const hasActiveDeployments = runTally(detail.deploymentRuns).active > 0;
  // 2026-11-23 策略稿裁决 #7：还没回测过时主按钮换成 Run backtest，Paper trade 降为次按钮并置灰（先看过回测再开模拟）
  const neverBacktested = history.data !== undefined && latestBacktest === null;
  const firstOrigin = detail.versions.find((version) => version.number === 1)?.origin;
  const templateName =
    firstOrigin?.kind === "official_template"
      ? (templates.data?.find((template) => template.id === firstOrigin.templateId)?.name ??
        firstOrigin.templateId)
      : null;
  const bot = detail.bot === null ? null : (botsById.get(detail.bot.botId) ?? null);
  // 版本行：当前版本看代码，旧版本与当前版本对比
  const openVersion = (version: StrategyVersionSummary) =>
    setCode(
      version.id === latestVersion?.id
        ? { kind: "view" }
        : { kind: "diff", baseVersionId: version.id },
    );

  return (
    <>
      <div className="bg-card sticky top-0 z-5">
        <PageHeader
          leading={<BackToStrategies />}
          title={script.name}
          actions={
            <div className="flex items-center gap-2">
              <Button asChild variant="secondary" leftIcon={<Bot aria-hidden="true" />}>
                {bot === null ? (
                  <Link to="/$locale/bot" params={{ locale }} data-testid="strategy-edit-with-ai">
                    {t`Edit with AI`}
                  </Link>
                ) : (
                  <Link
                    to="/$locale/bot/$botId"
                    params={{ locale, botId: bot.botId }}
                    search={{
                      draft: i18n._(
                        msg({
                          message: `Let’s improve my strategy “${ph({ name: script.name })}”: `,
                        }),
                      ),
                    }}
                    title={i18n._(msg({ message: `Continue in ${ph({ name: bot.name })}’s chat` }))}
                    data-testid="strategy-edit-with-ai"
                  >
                    {t`Edit with AI`}
                  </Link>
                )}
              </Button>
              {neverBacktested ? (
                <Button variant="secondary" disabled data-testid="strategy-paper-trade">
                  {t`Paper trade`}
                </Button>
              ) : null}
              <Button
                asChild
                variant={neverBacktested ? "primary" : "secondary"}
                leftIcon={<LineChart aria-hidden="true" />}
              >
                <Link
                  to="/$locale/strategies/$scriptId/backtest"
                  params={{ locale, scriptId }}
                  search={latestVersion === null ? {} : { version: latestVersion.id }}
                  data-testid="strategy-run-backtest"
                >
                  {t`Run backtest`}
                </Link>
              </Button>
              {neverBacktested ? null : (
                <Button
                  variant="primary"
                  disabled={latestVersion === null}
                  onClick={() => setDeploying(true)}
                  data-testid="strategy-paper-trade"
                >
                  {t`Paper trade`}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="secondary"
                    size="regular"
                    iconOnly
                    aria-label={t`More`}
                    title={t`More`}
                    data-testid="strategy-more"
                  >
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      disabled={source.data === undefined}
                      onSelect={() => setCode({ kind: "view" })}
                      data-testid="strategy-view-code"
                    >
                      <Code2 aria-hidden="true" />
                      {t`View code`}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setManage("rename")}
                      data-testid="strategy-rename"
                    >
                      <Pencil aria-hidden="true" />
                      {t`Rename`}
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    {/* 2026-11-23 策略稿裁决 #5：有活跃部署时删不了，置灰并说先停掉（服务端仍以 409 兜底） */}
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={hasActiveDeployments}
                      onSelect={() => setManage("delete")}
                      data-testid="strategy-delete"
                    >
                      <Trash2 aria-hidden="true" />
                      <span className="flex flex-col">
                        {t`Delete`}
                        {hasActiveDeployments ? (
                          <span className="text-muted-foreground text-caption">
                            {t`Stop its deployments first`}
                          </span>
                        ) : null}
                      </span>
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
        />
      </div>
      <div className="flex flex-col gap-4 px-6 pt-4 pb-8">
        <CreatedByStrip detail={detail} bots={botsById} templateName={templateName} />
        <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-4">
          <div className="flex min-w-0 flex-col gap-4">
            <RunningPerformance detail={detail} bots={botsById} />
            {latestVersion === null ? null : (
              <HowItTrades
                scriptId={scriptId}
                rules={source.data === undefined ? null : strategyRulesOf(source.data)}
                description={script.description}
                params={latestVersion.params}
                used={
                  latestBacktest?.versionId === latestVersion.id
                    ? latestBacktest.config.params
                    : null
                }
              />
            )}
          </div>
          <aside className="flex min-w-0 flex-col gap-4">
            <VersionsPanel
              versions={detail.versions}
              bots={botsById}
              disabled={source.data === undefined}
              onOpen={openVersion}
            />
            <BacktestsPanel
              scriptId={scriptId}
              backtests={backtests}
              versions={detail.versions}
              latestVersionId={latestVersion?.id ?? null}
            />
          </aside>
        </div>
      </div>
      {code === null || latestVersion === null || source.data === undefined ? null : (
        <CodeDialog
          session={session}
          scriptId={scriptId}
          scriptName={script.name}
          versions={detail.versions}
          latestSource={source.data.source}
          rulesBased={source.data.definition !== undefined}
          bots={botsById}
          botId={bot?.botId ?? null}
          mode={code}
          onModeChange={setCode}
          onClose={() => setCode(null)}
        />
      )}
      <RenameStrategyDialog
        session={session}
        scriptId={scriptId}
        name={script.name}
        open={manage === "rename"}
        onOpenChange={(open) => setManage(open ? "rename" : null)}
      />
      <DeleteStrategyDialog
        session={session}
        scriptId={scriptId}
        name={script.name}
        open={manage === "delete"}
        onOpenChange={(open) => setManage(open ? "delete" : null)}
      />
      {!deploying || latestVersion === null ? null : (
        <StartDeploymentDialog
          session={session}
          detail={detail}
          backtests={backtests}
          onClose={() => setDeploying(false)}
        />
      )}
    </>
  );
}
