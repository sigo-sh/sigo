// `strategy.deployment` 确认卡（SIGLA-1880，基础版）：模拟部署的启动 / 暂停 / 停止 / 换版本共用一张卡，按 `action` 出问句与行。
// 卡按建审批那一刻的快照渲染（不是模型复述），数值照抄、只加千分位；结算后出一句结论（或没做成的原因）。版式沿用单 action 写卡
// （稿 `mobile-bot-chat` 的卡片档：圆角 22、Decline / Confirm 两键）；文案与 web 卡同一套源串。部署页在 SIGLA-1884，卡片暂不可点。
// 实盘的开 / 暂停 / 停止（SIGLA-2056）同一张卡，标「Live」；开实盘只能在手机上批准，这里照常给 Confirm。所用回测样本偏少时
// 提示一句（SIGLA-2271，只提示不拦）。2026-11-18 策略 UI 评审第 4 批：开的那一步标题直接写动作（Start paper trading / Go live），
// 摘要行与开模拟 sheet 同口径（Strategy / Version / Setup / Initial capital / Drawdown cap）；Live 徽标用 accent（两壳模式徽标同一套）。
// 2026-11-23 策略稿裁决第 1 条：开实盘卡点 Confirm 先拉起确认 sheet（与开实盘流程确认步同一套必勾项），勾完 Go live 才批准。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { StrategyDeploymentCard } from "@sigla/agent-tooling";
import type { StrategyDeploymentApprovalCard, StrategyDeploymentOutcome } from "@sigla/bot";
import { withThousands } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, Tag, toneClass, useSheet } from "../../../../ui";
import { SmallBacktestCallout } from "../../../strategies/live-start/SmallBacktestCallout";
import { useSourcesLine } from "./ApprovalSourceBlock";
import { GoLiveConfirmSheet } from "./GoLiveConfirmSheet";
import { SkillsInContextRow, TaintSourcesLine } from "./SkillsInContext";

/** 卡头问句：哪个策略的哪个版本要做什么。 */
function useTitle(): (card: StrategyDeploymentCard) => string {
  const { i18n } = useLingui();
  return (card) => {
    const strategy = `${card.strategyName} v${String(card.versionNumber)}`;
    const live = card.mode === "live";
    switch (card.action) {
      // 开的那一步写动作，策略名与版本放进下面的摘要行
      case "start":
        return live ? i18n._(msg`Go live`) : i18n._(msg`Start paper trading`);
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
 * 卡身：「标签 · 值」行。开的那一步先写策略与版本（标题只写动作）；之后 Setup（市场 · 周期 · 杠杆）、初始资金、回撤上限；已在跑的另有
 * 状态与此刻权益；停实盘另有仓位怎么处理。
 */
function useRows(): (
  card: StrategyDeploymentCard,
) => { key: string; label: string; value: string }[] {
  const { t } = useLingui();
  return (card) => [
    ...(card.action === "start"
      ? [
          { key: "strategy", label: t`Strategy`, value: card.strategyName },
          { key: "version", label: t`Version`, value: `v${String(card.versionNumber)}` },
        ]
      : []),
    {
      key: "market",
      label: t`Setup`,
      value: `${card.coin} · ${card.interval} · ${String(card.leverage)}×`,
    },
    {
      key: "capital",
      label: t`Initial capital`,
      value: `${withThousands(card.capital)} USDC`,
    },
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
        return t`Runs on live Hyperliquid prices with simulated funds and keeps running when the app is closed. No real orders are placed.`;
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
  const colors = useThemeColors();
  const { sources: taintSources, line: sourcesLine } = useSourcesLine(
    approval.taintSources,
    approval.skillsInContext,
    untrustedDomains,
  );
  const { card, outcome } = approval;
  const title = useTitle()(card);
  const rows = useRows()(card);
  const footnote = useFootnote()(card);
  const outcomeText = useOutcomeText();
  const goLive = useSheet<true>();
  const router = useRouter();
  const testID = `bot-strategy-deployment-${approval.toolCallId}`;
  const liveStart = card.mode === "live" && card.action === "start";
  const confirm = async () => {
    if (liveStart && (await goLive.present()).status !== "confirmed") return;
    onAnswer(true);
  };
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <View className="flex-row items-start justify-between gap-3">
        <Text className="flex-1 text-title font-bold text-foreground">{title}</Text>
        {card.mode === "live" && (
          <View testID={`${testID}-live`}>
            <Tag tone="accent">{t({ message: "Live", context: "bot-deployment" })}</Tag>
          </View>
        )}
      </View>
      <SkillsInContextRow items={approval.skillsInContext} testID={testID} />
      {(approval.readThirdPartyText || taintSources.length > 0 || untrustedDomains !== null) && (
        <View
          testID={`${testID}-untrusted`}
          className="flex-row items-start gap-1.5 rounded-md bg-fill-3 px-2.5 py-2"
        >
          <Icon name="globe-outline" size={14} color={colors.warning} />
          <View className="flex-1 gap-0.5">
            <Text className="text-caption font-semibold text-foreground">
              {t`Read third-party text`}
            </Text>
            {sourcesLine !== null && <TaintSourcesLine sources={taintSources} line={sourcesLine} />}
          </View>
        </View>
      )}
      <View className="gap-[8px]">
        {rows.map((row) => (
          <View
            key={row.key}
            testID={`${testID}-row-${row.key}`}
            className="flex-row items-baseline justify-between gap-3"
          >
            <Text className="text-caption font-semibold text-foreground">{row.label}</Text>
            <Text className="flex-1 text-right text-caption text-foreground tabular-nums">
              {row.value}
            </Text>
          </View>
        ))}
      </View>
      {card.smallBacktest !== null && (
        <SmallBacktestCallout
          days={card.smallBacktest.days}
          tradeCount={card.smallBacktest.tradeCount}
          testID={`${testID}-small-backtest`}
        />
      )}
      <Text className="text-caption text-text-3">{footnote}</Text>
      {outcome === null ? (
        <View className="flex-row gap-[8px]">
          <Button
            testID={`${testID}-decline`}
            variant="secondary"
            size="regular"
            className="flex-1"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onPress={() => onAnswer(false)}
          >
            {t({ message: "Decline", context: "bot-deployment" })}
          </Button>
          <Button
            testID={`${testID}-confirm`}
            variant="primary"
            size="regular"
            className="flex-1"
            loading={answering === "approve"}
            disabled={answering === "decline"}
            onPress={() => void confirm()}
          >
            {t({ message: "Confirm", context: "bot-deployment" })}
          </Button>
        </View>
      ) : (
        <View className="gap-[6px]">
          <Text
            testID={`${testID}-status`}
            className={`text-caption ${toneClass(outcome.status === "done" ? "long" : "neutral")}`}
          >
            {outcomeText(card, outcome)}
          </Text>
          {outcome.status === "done" ? (
            // 2026-11-23 策略稿裁决 #12：暂停 / 停止 / 换版本带部署 id 去部署页；开模拟 / 开实盘的回执不带新部署 id
            //（回执结构归 Bot 侧，不改），去策略页（那里列着它的部署）
            <Text
              accessibilityRole="link"
              testID={`${testID}-view`}
              className="text-caption font-semibold text-info"
              onPress={() =>
                card.deploymentId === null
                  ? router.push({ pathname: "/strategy", params: { id: card.strategyId } })
                  : router.push({
                      pathname: "/strategy-deployment",
                      params: { id: card.deploymentId },
                    })
              }
            >
              {card.deploymentId === null ? t`View strategy ›` : t`View deployment ›`}
            </Text>
          ) : null}
        </View>
      )}
      {error !== null && <FieldError>{error}</FieldError>}
      {liveStart && outcome === null ? (
        <GoLiveConfirmSheet
          controller={goLive}
          needsSampleAck={card.smallBacktest !== null}
          testID={`${testID}-go-live`}
        />
      ) : null}
    </View>
  );
}
