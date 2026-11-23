// `strategy.deployment` 确认卡（SIGLA-1880，基础版）：模拟部署的启动 / 暂停 / 停止 / 换版本共用一张卡，按 `action` 出问句与行；
// 实盘的开 / 暂停 / 停止（SIGLA-2056）同一张卡，标「Live」，开实盘在这里只能拒绝、要到手机上确认；所用回测样本偏少时提示一句
//（SIGLA-2271，只提示不拦）。
// 卡按建审批那一刻的快照渲染（不是模型复述），数值照抄、只加千分位；结算后出一句结论（或没做成的原因）。完整的部署页在
// SIGLA-1882，卡片暂不可点。
// 2026-11-18 策略 UI 评审第 4 批（稿 `web-bot-chat` thread = strategy）：启动卡标题 = 动作（Start paper trading / Go live），策略名作
// 副行；摘要行与开模拟弹窗同口径（Version / Setup / Initial capital / Drawdown cap）；Live 徽标同全站 ModeBadge。只动策略专属的
// 标题与摘要行，审批来源块（ApprovalSourceBlock）、确认 / 拒绝的交互与结算回执不动。
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { AlertCircle, AlertTriangle, CheckCircle2, Clock, Smartphone, XCircle } from "lucide-react";

import type { StrategyDeploymentCard } from "@sigla/agent-tooling";
import type {
  StrategyDeploymentApprovalCard,
  StrategyDeploymentOutcome,
  StrategyDeploymentStatus,
} from "@sigla/bot";
import { withThousands } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import { ModeBadge } from "@/platform/strategy/StrategyBadges";
import { marketLabel } from "@/platform/strategy/strategyDisplay";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";

/** 卡头：启动写动作（与开模拟弹窗 / 开实盘同名，策略名另起副行）；其余是问句（哪个策略的哪个版本要做什么）。 */
function useTitle(): (card: StrategyDeploymentCard) => string {
  const { t, i18n } = useLingui();
  return (card) => {
    const strategy = `${card.strategyName} v${String(card.versionNumber)}`;
    const live = card.mode === "live";
    switch (card.action) {
      case "start":
        return live ? t`Go live` : t`Start paper trading`;
      case "pause":
        return live
          ? i18n._(msg({ message: `Pause the live deployment of ${ph({ strategy })}?` }))
          : i18n._(msg({ message: `Pause the paper deployment of ${ph({ strategy })}?` }));
      case "stop":
        return live
          ? i18n._(msg({ message: `Stop the live deployment of ${ph({ strategy })}?` }))
          : i18n._(msg({ message: `Stop the paper deployment of ${ph({ strategy })}?` }));
      case "switch_version":
        return i18n._(
          msg({
            message: `Switch ${ph({ name: card.strategyName })} from v${ph({ from: card.versionNumber })} to v${ph({ to: card.targetVersionNumber ?? card.versionNumber })}?`,
          }),
        );
    }
  };
}

/**
 * 卡身：「标签 · 值」行，与开模拟弹窗同口径——版本（换版本写「v3 → v4」）、Setup（市场与杠杆）、初始资金、回撤上限；已在跑的另有
 * 状态与此刻权益；停实盘另有仓位怎么处理。
 */
function useRows(): (
  card: StrategyDeploymentCard,
) => { key: string; label: string; value: string }[] {
  const { t } = useLingui();
  return (card) => [
    {
      key: "version",
      label: t`Version`,
      value:
        card.action === "switch_version" && card.targetVersionNumber !== null
          ? `v${String(card.versionNumber)} → v${String(card.targetVersionNumber)}`
          : `v${String(card.versionNumber)}`,
    },
    { key: "market", label: t`Setup`, value: marketLabel(card) },
    { key: "capital", label: t`Initial capital`, value: `${withThousands(card.capital)} USDC` },
    ...(card.maxDrawdownPct === null
      ? []
      : [{ key: "drawdown", label: t`Drawdown cap`, value: `${card.maxDrawdownPct}%` }]),
    ...(card.status === null
      ? []
      : [
          {
            key: "status",
            label: t({ message: "Status", context: "bot-deployment" }),
            value: card.status === "running" ? t`Running` : t`Paused`,
          },
        ]),
    ...(card.equity === null
      ? []
      : [{ key: "equity", label: t`Equity`, value: `${withThousands(card.equity)} USDC` }]),
    ...(card.position === null
      ? []
      : [
          {
            key: "position",
            label: t({ message: "Position", context: "bot-deployment" }),
            value: card.position === "close" ? t`Close at market` : t`Keep open`,
          },
        ]),
  ];
}

/** 卡脚注：这一步会怎样（模拟、不下真单；暂停不平仓；停止不可撤回；换版本保留账户）。实盘另一套（SIGLA-2056）。 */
function useFootnote(): (card: StrategyDeploymentCard) => string {
  const { t } = useLingui();
  return (card) => {
    if (card.mode === "live")
      switch (card.action) {
        case "start":
          return t`Trades your Hyperliquid account with real funds and keeps running when the app is closed.`;
        case "pause":
          return t`Stops placing orders and cancels unfilled entry orders. The position and its exit orders stay on the exchange. Resume it on your phone.`;
        case "stop":
          return card.position === "keep"
            ? t`Cancels the deployment's entry orders. The position and its exit orders stay on your account for you to manage. A stopped deployment can't be restarted.`
            : t`Closes the position at market and cancels the deployment's orders. A stopped deployment can't be restarted.`;
        case "switch_version":
          break;
      }
    switch (card.action) {
      case "start":
        // 稿 `web-bot-chat`（SIGLA-2189）：一句话；mobile 稿仍是长句
        return t`Simulated funds on live prices. No real orders are placed.`;
      case "pause":
        return t`The position and its exit orders stay open. Resume it from the deployment page.`;
      case "stop":
        return t`Closes the position at the latest price and archives the results. A stopped deployment can't be restarted.`;
      case "switch_version":
        return t`Keeps the simulated account and position. The script's state resets and orders from the old version are cancelled.`;
    }
  };
}

function useOutcomeText(): (
  card: StrategyDeploymentCard,
  outcome: StrategyDeploymentOutcome,
) => string {
  const { t, i18n } = useLingui();
  return (card, outcome) => {
    if (outcome.status === "declined") return t`Declined`;
    if (outcome.status === "expired") return t`Expired. Nothing was changed.`;
    if (outcome.status === "done" && card.mode === "live")
      switch (card.action) {
        case "start":
          return t`Live deployment started`;
        case "pause":
          return t`Live deployment paused`;
        case "stop":
          return t`Live deployment stopped`;
        case "switch_version":
          break;
      }
    if (outcome.status === "done")
      switch (card.action) {
        case "start":
          return t`Paper deployment started`;
        case "pause":
          return t`Paper deployment paused`;
        case "stop":
          return t`Paper deployment stopped`;
        case "switch_version":
          return i18n._(
            msg({
              message: `Switched to v${ph({ version: card.targetVersionNumber ?? card.versionNumber })}`,
            }),
          );
      }
    switch (outcome.failure) {
      case "script_failed": {
        const error = outcome.scriptError;
        if (error === null || error.line === null || error.column === null)
          return t`Not done: the script failed on recent candles.`;
        return i18n._(
          msg({
            message: `Not done: the script failed on recent candles (${ph({ code: error.code })} · line ${ph({ line: error.line })}, column ${ph({ column: error.column })}).`,
          }),
        );
      }
      case "deployment_not_found":
        return t`Not done: the deployment no longer exists.`;
      case "deployment_stopped":
        return t`Not done: the deployment is already stopped.`;
      case "version_not_found":
        return t`Not done: that version no longer exists.`;
      case "unknown_market":
      case "no_market_data":
        return t`Not done: there's no market data for this coin yet.`;
      case "leverage_exceeds_market":
        return t`Not done: the leverage is above this market's maximum.`;
      case "deployment_quota_exceeded":
        return t`Not done: you already have 10 active paper deployments.`;
      case "no_price":
        return t`Not stopped: there's no recent price. Try again shortly.`;
      case "live_start_blocked":
        return t`Not started: the live deployment checks didn't pass.`;
      case "close_failed":
        return t`Not stopped: the position wasn't fully closed. Its exit orders are still in place.`;
      case "cancel_failed":
        return t`Not stopped: some entry orders couldn't be cancelled.`;
      case "strategy_unavailable":
        return t`Not done: couldn't reach the strategy service. Try again.`;
      case "interrupted":
        return t`Interrupted and not retried. Check whether it took effect before trying again.`;
      default:
        return t`Not done.`;
    }
  };
}

/** 开实盘所用回测样本偏少（SIGLA-2271）：数据段天数与交易笔数，结果参考价值有限。只提示，不挡确认。 */
function SmallBacktestNote({
  sample,
}: {
  sample: NonNullable<StrategyDeploymentCard["smallBacktest"]>;
}) {
  const { t } = useLingui();
  const { days, tradeCount } = sample;
  return (
    <div
      className="bg-fill-2 rounded-control flex items-start gap-2 px-2.5 py-2"
      data-testid="strategy-deployment-small-backtest"
    >
      <AlertTriangle className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-label leading-4 font-semibold">{t`Small backtest sample`}</span>
        <span className="text-muted-foreground text-label leading-4">
          <Trans>
            This backtest only covers <Plural value={days} one="# day" other="# days" /> and{" "}
            <Plural value={tradeCount} one="# trade" other="# trades" />, so its results have
            limited value.
          </Trans>
        </span>
      </span>
    </div>
  );
}

const STATUS_ICON = {
  done: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<StrategyDeploymentStatus, "pending">, unknown>;

export function BotStrategyDeploymentCard({
  approval,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  approval: StrategyDeploymentApprovalCard;
  /** 本次回答读过网页内容 → 来源域名；没读过 → null。 */
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t } = useLingui();
  const { card, outcome } = approval;
  const title = useTitle()(card);
  const rows = useRows()(card);
  const footnote = useFootnote()(card);
  const outcomeText = useOutcomeText();
  const StatusIcon = outcome === null ? null : STATUS_ICON[outcome.status];
  return (
    <section
      data-testid={`bot-strategy-deployment-${approval.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body leading-5 font-medium">{title}</span>
          {card.action === "start" ? (
            <span className="text-muted-foreground text-label leading-4">{card.strategyName}</span>
          ) : null}
        </span>
        {card.mode === "live" && (
          <span className="shrink-0" data-testid="strategy-deployment-live">
            <ModeBadge mode="live" />
          </span>
        )}
      </div>
      <ApprovalSourceBlock
        executionTargets={[]}
        readThirdPartyText={approval.readThirdPartyText}
        taintSources={approval.taintSources}
        skillsInContext={approval.skillsInContext}
        untrustedDomains={untrustedDomains}
      />
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <li
            key={row.key}
            data-testid={`strategy-deployment-row-${row.key}`}
            className="text-label flex items-baseline justify-between gap-3 leading-5"
          >
            <span className="text-muted-foreground">{row.label}</span>
            <span className="text-right tabular-nums">{row.value}</span>
          </li>
        ))}
      </ul>
      {card.smallBacktest !== null && <SmallBacktestNote sample={card.smallBacktest} />}
      <span className="text-muted-foreground text-label leading-4">{footnote}</span>
      {outcome === null || StatusIcon === null ? (
        <div className="flex flex-wrap items-center gap-2">
          {card.confirmOnPhone ? (
            // 开实盘只能在手机上批准（SIGLA-2056）：这里只能拒绝
            <span
              className="text-muted-foreground text-label flex items-center gap-1.5 leading-4"
              data-testid="strategy-deployment-confirm-on-phone"
            >
              <Smartphone className="size-3.5 shrink-0" aria-hidden="true" />
              {t`Confirm on your phone`}
            </span>
          ) : (
            <Button
              type="button"
              size="small"
              variant="primary"
              loading={answering === "approve"}
              disabled={answering === "decline"}
              onClick={() => onAnswer(true)}
              data-testid="strategy-deployment-confirm"
            >
              {t({ message: "Confirm", context: "bot-deployment" })}
            </Button>
          )}
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="strategy-deployment-decline"
          >
            {t({ message: "Decline", context: "bot-deployment" })}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2" data-testid="strategy-deployment-status">
          <StatusIcon
            className={cn(
              "size-3.5 shrink-0",
              outcome.status === "done" ? "text-long" : "text-muted-foreground",
            )}
            aria-hidden="true"
          />
          <span className="text-muted-foreground text-label leading-4">
            {outcomeText(card, outcome)}
          </span>
          {outcome.status === "done" ? <ReceiptLink card={card} /> : null}
        </div>
      )}
      {error !== null && (
        <span role="alert" className="text-destructive text-label leading-4">
          {error}
        </span>
      )}
    </section>
  );
}

/**
 * 做成了的回执后面一个去处（2026-11-23 策略稿裁决 #12）：暂停 / 停止 / 换版本的卡带部署 id，直接去部署页；开模拟 / 开实盘的回执
 * 不带新部署的 id（回执结构归 Bot 侧，不改），去策略页（那里列着它的部署）。
 */
function ReceiptLink({ card }: { readonly card: StrategyDeploymentCard }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const className = "text-info text-label shrink-0 leading-4 hover:underline";
  return card.deploymentId === null ? (
    <Link
      to="/$locale/strategies/$scriptId"
      params={{ locale, scriptId: card.strategyId }}
      className={className}
      data-testid="strategy-deployment-view-strategy"
    >
      {t`View strategy ›`}
    </Link>
  ) : (
    <Link
      to="/$locale/strategies/$scriptId/deployments/$deploymentId"
      params={{ locale, scriptId: card.strategyId, deploymentId: card.deploymentId }}
      className={className}
      data-testid="strategy-deployment-view-deployment"
    >
      {t`View deployment ›`}
    </Link>
  );
}
