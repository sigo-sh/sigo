// 部署页页头（SIGLA-1882，稿 `web-deployment`；2026-11-18 策略 UI 评审第 1 批）：返回 · 策略名（进策略页）· 模式徽标 · 状态（圆点 +
// 文字，不在运行时带原因；同列表 / 策略页，不再用彩色胶囊）；副行只写市场（币 · 周期 · 杠杆），出处挪到正文顶部一行（`StartedByStrip`）。
// 右侧 = 暂停（secondary）/ 恢复（primary）· 停止（secondary 红字，危险留给停止弹窗）· ⋯（静音通知、Switch version）；已停止全收起。
// 实盘的恢复、换版本由页面改开「去手机上做」弹窗，这里只发意图。
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeftRight, Bell, BellOff, ChevronLeft, MoreHorizontal } from "lucide-react";

import type { BotView } from "@sigla/bot";
import { formatChartDate } from "@sigla/shared-kernel";
import { useMuteDeployment, type Deployment, type StrategyOwnerSession } from "@sigla/strategy";
import { readStrategyError, resumeGateOf } from "@sigla/strategy/shell";
import { cn, PageHeader } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { BotAvatar } from "@/platform/bot/BotAvatar";
import { ModeBadge, StatusDot } from "@/platform/strategy/StrategyBadges";
import { lifecycleFailure } from "@/platform/strategy/strategyCopy";
import { runStatus } from "@/platform/strategy/strategyDisplay";

import { leverageLabel, statusReason } from "./deploymentCopy";

export function BackToStrategy({ scriptId }: { readonly scriptId: string }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant="ghost" size="small" iconOnly>
      <Link
        to="/$locale/strategies/$scriptId"
        params={{ locale, scriptId }}
        aria-label={t`Back to strategy`}
        title={t`Strategy`}
      >
        <ChevronLeft aria-hidden="true" />
      </Link>
    </Button>
  );
}

/** 状态：圆点 + 文字，不在运行时后面带原因（muted）。 */
function StatusLine({ deployment }: { readonly deployment: Deployment }) {
  const { t, i18n } = useLingui();
  const status = runStatus(deployment);
  const reason = statusReason(i18n, deployment);
  return (
    <span
      className={cn(
        "text-body flex min-w-0 shrink items-center gap-1.5 font-normal",
        status.kind === "paused" && "text-warning",
        status.kind === "stopped" && "text-muted-foreground",
      )}
      data-testid="deployment-status"
    >
      <StatusDot status={status.kind} />
      <span className="truncate">
        {status.kind === "running" ? t`Running` : status.kind === "paused" ? t`Paused` : t`Stopped`}
        {reason === null ? null : <span className="text-muted-foreground">{` · ${reason}`}</span>}
      </span>
    </span>
  );
}

/** 「Started … by …」：Bot 发起的链回那个 Bot 的对话；所有者发起的，实盘只可能在手机上。 */
function StartedBy({
  deployment,
  bots,
}: {
  readonly deployment: Deployment;
  readonly bots: ReadonlyMap<string, BotView> | null;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const started = formatChartDate(deployment.startedAt, i18n.locale, { withTime: true });
  const { provenance } = deployment;
  if (provenance === null) return <Trans>Started {started}</Trans>;
  if (provenance.kind === "user") {
    return deployment.mode === "live" ? (
      <Trans>Started {started} by you, on your phone</Trans>
    ) : (
      <Trans>Started {started} by you</Trans>
    );
  }
  // Bot 列表还没到：先不说是谁
  if (bots === null) return <Trans>Started {started}</Trans>;
  const bot = bots.get(provenance.botId);
  if (bot === undefined) {
    const deleted = t`a deleted bot`;
    return (
      <Trans>
        Started {started} by {deleted}
      </Trans>
    );
  }
  const botName = bot.name;
  return (
    <Trans>
      Started {started} by{" "}
      <Link
        to="/$locale/bot/$botId"
        params={{ locale, botId: bot.botId }}
        title={t`Open the conversation`}
        className="text-info inline-flex items-center gap-1 font-medium hover:underline"
        data-testid="deployment-started-by-bot"
      >
        <BotAvatar avatar={bot.avatar} size={16} />
        {botName}
      </Link>
    </Trans>
  );
}

/** 正文顶部的出处一行：版本 · 谁什么时候启动的（同策略页的 Created by）。 */
export function StartedByStrip({
  deployment,
  versionNumber,
  bots,
}: {
  readonly deployment: Deployment;
  readonly versionNumber: number | null;
  /** Bot 列表还没取到为 null。 */
  readonly bots: ReadonlyMap<string, BotView> | null;
}) {
  return (
    <div
      className="text-label text-muted-foreground flex min-w-0 items-center gap-1.5"
      data-testid="deployment-started-by"
    >
      <span className="text-foreground font-medium">
        {versionNumber === null ? "—" : `v${versionNumber}`}
      </span>
      <span aria-hidden="true">{"·"}</span>
      <span className="inline-flex min-w-0 items-center gap-1 truncate">
        <StartedBy deployment={deployment} bots={bots} />
      </span>
    </div>
  );
}

export function DeploymentHeader({
  session,
  deployment,
  name,
  onPause,
  onResume,
  onSwitchVersion,
  onStop,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  /** 策略名；还没取到为 null。 */
  readonly name: string | null;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onSwitchVersion: () => void;
  readonly onStop: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const mute = useMuteDeployment(session);
  const status = runStatus(deployment);
  const live = deployment.mode === "live";
  const { config } = deployment;
  // 恢复走共享的 resumeGateOf（同 mobile）：暂停原因是历史、不随对账完成更新，服务端按当下状况判断，所以按钮不锁；
  // 下单结果没查清时只在 title 里提醒，没好转时恢复弹窗里给服务端的说明
  const gate = resumeGateOf(deployment);
  const settling = gate?.kind === "resume" && gate.caution === "unknown";

  const toggleMute = (muted: boolean) =>
    void submitToast({
      loading: muted ? t`Muting notifications…` : t`Turning notifications on…`,
      run: () => mute.mutateAsync({ deploymentId: deployment.id, muted }),
      resolve: () => ({
        tone: "success",
        message: muted ? t`Notifications muted` : t`Notifications on`,
      }),
      resolveError: (error) => lifecycleFailure(i18n, readStrategyError(error)),
    });

  return (
    <PageHeader
      leading={<BackToStrategy scriptId={deployment.scriptId} />}
      title={
        <span className="flex min-w-0 items-center gap-2">
          <Link
            to="/$locale/strategies/$scriptId"
            params={{ locale, scriptId: deployment.scriptId }}
            title={t`Open strategy`}
            className="truncate hover:underline"
          >
            {name ?? t`Deployment`}
          </Link>
          <ModeBadge mode={deployment.mode} />
          <StatusLine deployment={deployment} />
        </span>
      }
      subtitle={`${config.coin} · ${config.interval} · ${leverageLabel(i18n, config.leverage)}`}
      actions={
        status.kind === "stopped" ? undefined : (
          <>
            {status.kind === "running" ? (
              <Button variant="secondary" onClick={onPause} data-testid="deployment-pause">
                {t`Pause`}
              </Button>
            ) : (
              <Button
                variant="primary"
                title={
                  settling
                    ? t`You can resume once the order is settled`
                    : live
                      ? t`Resume on your phone`
                      : t`Resume`
                }
                onClick={onResume}
                data-testid="deployment-resume"
              >
                {t`Resume`}
              </Button>
            )}
            <Button
              variant="secondary"
              className="text-destructive hover:text-destructive"
              onClick={onStop}
              data-testid="deployment-stop"
            >
              {t`Stop`}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="regular"
                  iconOnly
                  aria-label={t`More`}
                  title={t`More`}
                  data-testid="deployment-more"
                >
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    disabled={mute.isPending}
                    onSelect={() => toggleMute(!deployment.muted)}
                    data-testid="deployment-mute"
                  >
                    {deployment.muted ? (
                      <Bell aria-hidden="true" />
                    ) : (
                      <BellOff aria-hidden="true" />
                    )}
                    {deployment.muted ? t`Unmute notifications` : t`Mute notifications`}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={onSwitchVersion}
                    data-testid="deployment-switch-version"
                  >
                    <ArrowLeftRight aria-hidden="true" />
                    {t`Switch version`}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )
      }
    />
  );
}
