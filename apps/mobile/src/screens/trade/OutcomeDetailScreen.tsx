// Outcome 完整详情屏（SIGLA-2167 改版，设计规格 `docs/specs/2026-11-08-outcome-browse-design.md` §5）。
//
// 判官 = 钉住的 canvas 稿 `mobile-outcome-detail.dc.html`：顶栏 `Market | Ask Bot` 分段 + 分享 / Pro，
// 市场图标 + 标题 + 分类 · deployer · 结算日，大概率数字 + 24h 变化，整幅多结果阶梯图（终点胶囊），
// Outcomes 列表（点选切换高亮与底部按钮对象），Your position，About + Full rules，底部 Buy Yes / No。
//
// 业务全部来自 `@sigla/outcome` 包根（市场读模型、概率历史、持仓、卡片行投影）；本屏只持两份本地选择态
// （当前结果 / 侧、图时间窗）。选择存稳定身份（outcomeId + binarySide）而不是 slot 快照，行情刷新时不会
// 拿到陈旧对象。买入进 SIGLA-2168 的全屏下单页（`/outcome-trade`），Pro 顶栏入口仍进双栏交易面。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useOutcomeHeaderStats,
  useOutcomeProbabilityHistory,
  useOutcomeProbabilityWindow,
  type OutcomeBrowseMarket,
  type OutcomeCard,
  type OutcomeCardRow,
  type OutcomeNavigationTarget,
  type OutcomeSide,
} from "@sigla/outcome";
import {
  formatOutcomeCents,
  outcomeSideTradeTargets,
  projectOutcomeDetailCard,
} from "@sigla/outcome/shell";
import { DEFAULT_PERP_COIN } from "@sigla/perps/shell";

import { siglaWebOrigin } from "../../platform/api/siglaOrigins";
import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { projectDailyChangePercent } from "../../platform/format/dailyChange";
import { trendTone } from "../../platform/format/signedTone";
import { useOpenOutcomeTrade } from "../../platform/market-picker/outcomeTradeEntry";
import { useTradeTargetSelection } from "../../platform/market-picker/tradeTarget";
import { useAskBot } from "../../platform/market-search/useAskBot";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { ScrollViewportProvider } from "../../platform/navigation/ScrollViewport";
import { useLinkSharing } from "../../platform/sharing/useLinkSharing";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { BottomActionBar, Button, Header, Screen, Segmented, SignedText, useSheet } from "../../ui";
import { MarketGroupCard } from "../messages/group/MarketGroupCard";
import { Hip4DeployerDisclaimer } from "./market-data/Hip4DeployerDisclaimer";
import { OutcomeBrowseChip } from "./outcome/browse/OutcomeBrowseCard";
import {
  outcomeChanceText,
  outcomeSettlementDateText,
  outcomeVolumeText,
} from "./outcome/browse/outcomeBrowseFormat";
import { OutcomeBrowseIcon } from "./outcome/browse/OutcomeBrowseIcon";
import { outcomeRowPaint } from "./outcome/browse/outcomeBrowsePalette";
import { OutcomeDetailAbout } from "./outcome/OutcomeDetailAbout";
import { OutcomeDetailChart } from "./outcome/OutcomeDetailChart";
import { multiplierText } from "./outcome/outcomeDetailFormat";
import { OutcomeDetailOutcomes } from "./outcome/OutcomeDetailOutcomes";
import { OutcomeDetailPositions } from "./outcome/OutcomeDetailPositions";
import { OutcomeDetailRulesSheet } from "./outcome/OutcomeDetailRulesSheet";

export interface OutcomeDetailInitialSelection {
  readonly outcomeId: number;
  readonly side: OutcomeSide;
}

interface OutcomeSelection {
  readonly outcomeId: number;
  readonly binarySide: 0 | 1;
}

const BINARY_SIDE_OF: Record<OutcomeSide, 0 | 1> = { yes: 0, no: 1 };

/** 选中结果的身份（outcomeId + 侧），不 Hold slot 快照。 */
function selectionOf(target: OutcomeNavigationTarget): OutcomeSelection {
  return { outcomeId: target.slot.outcomeId, binarySide: target.side.binarySide };
}

/** 当前选择对应的结果行：question 只按 outcomeId 匹配（列表只列 Yes 行），standalone 还要对上侧。 */
function selectedRowOf(
  market: OutcomeBrowseMarket,
  rows: ReadonlyArray<OutcomeCardRow>,
  targets: ReadonlyArray<OutcomeNavigationTarget>,
  selection: OutcomeSelection,
): OutcomeCardRow | undefined {
  return rows.find((row) => {
    const target = targets.find((candidate) => candidate.coin === row.coin);
    if (target === undefined) return false;
    if (market.identity.kind === "standalone") {
      return (
        target.slot.outcomeId === selection.outcomeId &&
        target.side.binarySide === selection.binarySide
      );
    }
    return target.slot.outcomeId === selection.outcomeId;
  });
}

export function OutcomeDetailScreen({
  market,
  card,
  initial,
}: {
  readonly market: OutcomeBrowseMarket;
  readonly card: OutcomeCard;
  readonly initial: OutcomeDetailInitialSelection;
}) {
  const tradeTarget = useTradeTargetSelection();
  const openOutcomeTrade = useOpenOutcomeTrade();
  const { t, i18n } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const demand = useScreenDemand();
  const address = useAuthedAddress();
  const askBot = useAskBot();
  const rulesSheet = useSheet();
  const [selection, setSelection] = useState<OutcomeSelection>(() => ({
    outcomeId: initial.outcomeId,
    binarySide: BINARY_SIDE_OF[initial.side],
  }));
  const chart = useOutcomeProbabilityWindow("1W");

  // 全部结果 / 两侧都进列表（浏览卡默认只列 question 前 3 行，详情要放开）。
  const detailCard = projectOutcomeDetailCard(market) ?? card;
  const rows = detailCard.rows;
  const targets = outcomeSideTradeTargets(market);
  const selectedRow =
    selectedRowOf(market, rows, targets, selection) ??
    rows.find((row) => row.coin === market.firstYesCoin) ??
    rows[0];

  // hooks 必须无条件先跑：结果 / 时间窗换了只改参数，不能因「市场暂不可用」提前 return 改变调用顺序。
  const { ticker } = useOutcomeHeaderStats(selectedRow?.coin, undefined, demand);
  const history = useOutcomeProbabilityHistory(
    rows.map((row) => ({ coin: row.coin, label: row.label })),
    chart.window,
    demand,
  );
  const sharing = useLinkSharing(
    () => `${siglaWebOrigin()}/outcomes/${encodeURIComponent(selectedRow?.slug ?? "")}`,
  );

  if (selectedRow === undefined) {
    return (
      <Screen surface="plain" testID="outcome-detail-unavailable">
        <Header title={card.title} />
        <Text className="p-5 text-muted-foreground">
          <Trans>This outcome market is unavailable.</Trans>
        </Text>
      </Screen>
    );
  }

  const selectedTarget = targets.find((target) => target.coin === selectedRow.coin);
  const slot = selectedTarget?.slot;
  if (slot === undefined) {
    return (
      <Screen surface="plain" testID="outcome-detail-unavailable">
        <Header title={card.title} />
        <Text className="p-5 text-muted-foreground">
          <Trans>This outcome market is unavailable.</Trans>
        </Text>
      </Screen>
    );
  }

  const slotTargets = targets.filter((target) => target.slot.outcomeId === slot.outcomeId);
  const yesTarget = slotTargets.find((target) => target.side.side === "yes");
  const noTarget = slotTargets.find((target) => target.side.side === "no");
  const yesLabel = yesTarget?.side.label ?? t`Yes`;
  const noLabel = noTarget?.side.label ?? t`No`;
  const change = projectDailyChangePercent(ticker?.dailyChange);
  const chartSeries = rows.map((row) => ({
    coin: row.coin,
    label: row.label,
    color: outcomeRowPaint(row, {
      outcomeYes: colors.outcomeYes,
      outcomeNo: colors.outcomeNo,
      foreground: colors.foreground,
      fill2: colors.fill2,
    }).color,
    selected: row.coin === selectedRow.coin,
    points: history.data?.find((line) => line.coin === row.coin)?.points ?? [],
  }));

  const settlesDate = outcomeSettlementDateText(market.settlesAt, i18n.locale);
  const categoryLabels = {
    crypto: t`Crypto`,
    economics: t`Economics`,
    tradfi: t`Tradfi`,
    sports: t`Sports`,
    other: t`Other`,
  } as const;
  const subtitleParts = [
    categoryLabels[detailCard.categoryKey],
    ...(detailCard.venue === undefined ? [] : [detailCard.venue]),
    ...(settlesDate === undefined
      ? []
      : [i18n._(msg({ message: `Settles ${ph({ date: settlesDate })}` }))]),
  ];

  const askText = i18n._(
    msg({
      message: `What do you think about this outcome market: ${ph({ title: detailCard.title })}`,
    }),
  );

  // Pro 入口（SIGLA-2166）：把当前结果 / 侧设成活跃 outcome 市场，再 push 独立路由的双栏交易屏。
  const openPro = (): void => {
    tradeTarget.open(
      { kind: "outcome", locator: selectedRow.slug },
      { openTrade: () => router.push("/outcome-pro") },
    );
  };
  const buy = (slug: string): void =>
    openOutcomeTrade(slug, "buy", () => router.push("/outcome-trade"));
  const leaveToMainMarket = (): void => {
    tradeTarget.select({ kind: "perp", locator: DEFAULT_PERP_COIN });
    router.navigate("/(tabs)/trade");
  };

  const yesCents = formatOutcomeCents(yesTarget?.chance?.toFixed(), 0);
  const noCents = formatOutcomeCents(noTarget?.chance?.toFixed(), 0);
  // 赔率取成交侧概率（question 的 rows 只列 Yes 行，No 侧的 row 不存在，不能按 coin 反查）。
  const yesMultiplier = yesTarget?.multiplier;
  const noMultiplier = noTarget?.multiplier;
  // 成交量 chip 与浏览卡 / 零成交隐藏同源：全部结果两侧合计（SIGLA-2175 / SIGLA-2176）。
  const volumeText = outcomeVolumeText(detailCard.selectorVolume24h);

  return (
    <Screen surface="plain" testID="outcome-detail-screen">
      <Header
        title={detailCard.title}
        titleView={
          <Segmented
            testID="outcome-detail-tabs"
            accessibilityRole="tab"
            className="w-[160px]"
            options={[
              { value: "market", label: t`Market` },
              { value: "askBot", label: t`Ask Bot` },
            ]}
            value="market"
            onChange={(value) => {
              if (value === "askBot") askBot(askText);
            }}
          />
        }
        rightIcons={[
          {
            name: "share-outline",
            accessibilityLabel: t`Share`,
            onPress: () => void sharing.share(),
          },
          {
            name: "stats-chart-outline",
            accessibilityLabel: t`Pro trading view`,
            onPress: openPro,
          },
        ]}
        border={false}
      />
      <Hip4DeployerDisclaimer venue={market.venue} onDecline={leaveToMainMarket} />
      <ScrollViewportProvider>
        {(scroll) => (
          <ScrollView
            className="flex-1"
            contentContainerClassName="pb-6"
            showsVerticalScrollIndicator={false}
            onScroll={scroll.onScroll}
            onLayout={scroll.onLayout}
            scrollEventThrottle={160}
          >
            <View className="flex-row items-center gap-3.5 px-gutter pt-1.5">
              <OutcomeBrowseIcon card={detailCard} size={52} />
              <Text className="min-w-0 flex-1 text-headline font-extrabold leading-[27px] text-foreground">
                {detailCard.title}
              </Text>
            </View>
            <Text
              testID="outcome-detail-subtitle"
              numberOfLines={2}
              className="px-gutter pt-2 text-label text-muted-foreground"
            >
              {subtitleParts.join(" · ")}
            </Text>

            <View className="flex-row items-baseline gap-2 px-gutter pt-[18px]">
              <Text
                testID="outcome-detail-chance"
                style={{
                  color: outcomeRowPaint(selectedRow, {
                    outcomeYes: colors.outcomeYes,
                    outcomeNo: colors.outcomeNo,
                    foreground: colors.foreground,
                    fill2: colors.fill2,
                  }).color,
                }}
                className="font-mono-bold text-display-lg"
              >
                {outcomeChanceText(selectedRow.chance)}
              </Text>
              <Text
                testID="outcome-detail-selected"
                numberOfLines={1}
                className="min-w-0 shrink text-body font-semibold text-foreground"
              >
                {selectedRow.label}
              </Text>
              <SignedText
                testID="outcome-detail-change"
                size="sm"
                mono
                weight="semibold"
                tone={trendTone(change.tone)}
                text={
                  ticker?.dailyChange === undefined
                    ? change.percentText
                    : i18n._(msg({ message: `${ph({ change: change.percentText })} 24h` }))
                }
                className="ml-auto"
              />
            </View>

            <View className="pt-2">
              <OutcomeDetailChart
                series={chartSeries}
                isLoading={history.isLoading}
                isError={history.isError}
                onRetry={() => void history.refetch()}
              />
            </View>
            <View className="flex-row items-center justify-between px-gutter pt-3">
              <View testID="outcome-detail-volume">
                <OutcomeBrowseChip mono>{`${volumeText} Vol`}</OutcomeBrowseChip>
              </View>
              <Segmented
                small
                testID="outcome-detail-window"
                className="w-[200px]"
                options={chart.windows.map((value) => ({ value, label: value }))}
                value={chart.window}
                onChange={chart.setWindow}
              />
            </View>

            <OutcomeDetailOutcomes
              market={market}
              rows={rows}
              selectedCoin={selectedRow.coin}
              onSelect={(coin) => {
                const target = targets.find((candidate) => candidate.coin === coin);
                if (target !== undefined) setSelection(selectionOf(target));
              }}
            />
            <OutcomeDetailPositions market={market} address={address} demand={demand} />
            {/* 群卡在 Your position 与 About 之间（ADR-0284 §3）；滚进屏幕才拉取。 */}
            <MarketGroupCard
              market={`outcome:${slot.outcomeId}`}
              testID="outcome-detail-market-group-card"
            />
            <OutcomeDetailAbout market={market} onOpenRules={() => void rulesSheet.present()} />
          </ScrollView>
        )}
      </ScrollViewportProvider>
      <BottomActionBar>
        <Button
          size="large"
          variant="outcomeYes"
          sub={multiplierText(yesMultiplier)}
          testID="outcome-detail-buy-yes"
          disabled={yesTarget === undefined}
          onPress={yesTarget === undefined ? undefined : () => buy(yesTarget.slug)}
        >
          <Trans>
            Buy {yesLabel} {yesCents}
          </Trans>
        </Button>
        <Button
          size="large"
          variant="outcomeNo"
          sub={multiplierText(noMultiplier)}
          testID="outcome-detail-buy-no"
          disabled={noTarget === undefined}
          onPress={noTarget === undefined ? undefined : () => buy(noTarget.slug)}
        >
          <Trans>
            Buy {noLabel} {noCents}
          </Trans>
        </Button>
      </BottomActionBar>
      <OutcomeDetailRulesSheet controller={rulesSheet} market={market} />
    </Screen>
  );
}
