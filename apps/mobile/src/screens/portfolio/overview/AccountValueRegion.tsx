// Portfolio 子视图顶部区（设计稿 portfolio-tabs.jsx `MPortfolioTab`，SIGLA-1062）—— Account Value / PNL
// 指标切换 + 👁 → 大数 → Range PnL 文字行 + 区间名 → 面积曲线 → 区间档。派生全在
// `summarizePortfolioHistory`（经 `rangeSummaryOf`），View 只格式化 + 着色（金融硬规则）。
//
// 两个指标的口径（SIGLA-1059 Implementation Decisions）：
//   · Account Value：大数 = [[Total Equity]]（balances 切片的实时值，**不取**曲线末点）；徽标 = 所选档
//     [[Range PnL]] 金额 + 百分比；曲线 = Account Value History，照稿用 accent 色（不随盈亏变色）。
//   · PNL：大数 = 所选档 Range PnL（`pnlChangeUsdc`，HL 已净出入金），按符号着色；徽标隐藏；
//     曲线 = pnlHistory，颜色随符号。
// 区间档由父级持有（同一个区间值还驱动 Performance 区），指标是本区的屏内本地状态。
//
// 👁 = 共享隐私偏好 `hideBalances` 的写入口（ADR-0137 全仓唯一隐私眼睛），照稿挂在指标切换行。
// 开启时金额遮罩，且凡由盈亏正负派生的颜色（徽标底色、PNL 大数与曲线色）一并中性化——留着就等于
// 把遮掉的方向又说了一遍。
//
// SIGLA-506：equity 与 history 是屏级共享 read contract 的两个切片，各有各的三态——history 失败时
// **不**画空曲线（那是在冒充「这个账户没有历史」），equity 失败时印 `Unavailable` 而不是 `--`。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type {
  AccountSummaryBalances,
  AccountSummarySliceRead,
  PortfolioHistorySnapshot,
  PortfolioRangeKey,
} from "@sigla/portfolio";
import {
  numberForChart,
  PORTFOLIO_RANGE_OPTIONS,
  rangeSnapshotOf,
  rangeSummaryOf,
} from "@sigla/portfolio/shell";
import { safeBN } from "@sigla/shared-kernel";
import { setHideBalances, useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { formatOfficialUsd, pnlTone } from "../../../platform/format/usd";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { AreaCurve, Icon, SignedText, Skeleton, toneClass } from "../../../ui";
import { formatPnlUsd, formatSignedPct } from "../format";
import { useRangeName } from "./portfolioRange";

type PortfolioMetric = "value" | "pnl";

type HistorySlice = AccountSummarySliceRead<ReadonlyArray<PortfolioHistorySnapshot>>;

/** 大数的排版档（不含 margin / 颜色——同时是骨架 `matchText` 的量高依据，带 margin 会让骨架高出 4px）。 */
const BIG_NUMBER_CLASS = "font-mono-bold tracking-tight text-display-lg";

/** 曲线区：history 三态各有各的呈现，失败态绝不退化成一条平线。 */
function MetricCurve({
  history,
  rangeKey,
  metric,
  color,
}: {
  history: HistorySlice;
  rangeKey: PortfolioRangeKey;
  metric: PortfolioMetric;
  color: string;
}) {
  const snapshot = rangeSnapshotOf(
    history.status === "ready" ? history.value : undefined,
    rangeKey,
  );
  const { t } = useLingui();

  if (history.status === "loading") {
    return <Skeleton testID="portfolio-history-loading" className="h-[108px] rounded-card" />;
  }
  if (history.status === "unavailable") {
    return (
      <View
        testID="portfolio-history-unavailable"
        className="h-[108px] items-center justify-center rounded-card bg-fill-3"
      >
        <Text className="font-normal text-label text-text-3">{t`Chart unavailable`}</Text>
      </View>
    );
  }

  const series = metric === "value" ? snapshot?.accountValueHistory : snapshot?.pnlHistory;
  const values = (series ?? []).map((p) => numberForChart(p.value));
  if (values.length === 0) {
    return (
      <View
        testID="portfolio-history-empty"
        className="h-[108px] items-center justify-center rounded-card bg-fill-3"
      >
        <Text className="font-normal text-label text-text-3">{t`No history yet`}</Text>
      </View>
    );
  }
  return <AreaCurve values={values} color={color} height={108} />;
}

/** 大数：读状态未定出骨架，读不到印 `Unavailable`，只有 ready 才出数字。 */
function HeadlineNumber({
  status,
  text,
  colorClass,
}: {
  status: "loading" | "ready" | "unavailable";
  text: string;
  colorClass: string;
}) {
  const { t } = useLingui();
  if (status === "loading") {
    return (
      <Skeleton
        testID="portfolio-account-value-loading"
        className="mt-1 w-48 rounded-md"
        matchText={BIG_NUMBER_CLASS}
      />
    );
  }
  return (
    <Text
      className={
        status === "ready"
          ? `mt-1 ${BIG_NUMBER_CLASS} ${colorClass}`
          : "mt-1 font-bold tabular-nums tracking-tight text-headline text-muted-foreground"
      }
      testID="portfolio-account-value"
    >
      {status === "ready" ? text : t`Unavailable`}
    </Text>
  );
}

export function AccountValueRegion({
  balances,
  history,
  rangeKey,
  onRangeChange,
}: {
  balances: AccountSummarySliceRead<AccountSummaryBalances>;
  history: HistorySlice;
  rangeKey: PortfolioRangeKey;
  onRangeChange: (rangeKey: PortfolioRangeKey) => void;
}) {
  const { keys: rangeKeys } = PORTFOLIO_RANGE_OPTIONS;
  const colors = useThemeColors();
  const { t } = useLingui();
  const [metric, setMetric] = useState<PortfolioMetric>("value");
  const hideBalances = useHideBalances();
  const rangeName = useRangeName(rangeKey);

  // 区间盈亏（pnlChange，HL `pnlHistory` 首尾差，已净出入金调整）取**所选档位**快照（SIGLA-795）。
  // 🔒 24H 档与首页 Trading24hPnlRegion 同一口径（SIGLA-783）。分子与分母（区间起点账户价值）都
  // 留在同一份快照内——不准拿上方实时的 Total Equity 当分母，两者不同源（见 CONTEXT.md「Range PnL」）。
  // 设计稿 mock 的 `pnl / (equity - pnl)` 判定为设计稿功能有误，不采用（SIGLA-1059）。
  const summary = rangeSummaryOf(history.status === "ready" ? history.value : undefined, rangeKey);
  const pnlChange = summary ? safeBN(summary.pnlChangeUsdc) : undefined;
  // 分母 ≤ 0（典型：allTime 从零起步的账户）时百分比未知 ⇒ `undefined`，只出金额，
  // 不得印 `(+0.00%)` 把「未知」冒充成「零」。
  const pnlPct = summary?.pnlChangePct !== undefined ? safeBN(summary.pnlChangePct) : undefined;
  // 盈亏方向按**显示带**判（与 `formatPnlUsd` 同一零带）：不足半分印 `$0.00` 却染红，等于用颜色说了
  // 数字没说的方向。徽标、PNL 大数、PNL 曲线三处同此一判；文字零 / 未知走 neutral，曲线零 / 未知仍归涨色。
  const pnlChangeTone = pnlTone(pnlChange);
  const pnlDown = pnlChangeTone === "short";

  const isPnl = metric === "pnl";
  // Account Value 曲线照稿恒 accent（不携带盈亏方向，遮罩态也无需中性化）；PNL 曲线随符号，遮罩时转中性。
  const curveColor = !isPnl
    ? colors.primary
    : hideBalances
      ? colors.text3
      : pnlDown
        ? colors.short
        : colors.long;

  // PNL 大数的三态跟 history 切片走；该档快照缺席（ready 但 HL 未回该窗口）是「没数据」，印 `--`。
  const headline = isPnl
    ? {
        status: history.status,
        text: maskBalance(formatPnlUsd(pnlChange), hideBalances && pnlChange !== undefined),
        colorClass: toneClass(hideBalances ? undefined : pnlChangeTone),
      }
    : {
        status: balances.status,
        text:
          balances.status === "ready"
            ? maskBalance(formatOfficialUsd(balances.value.totalEquityUsdc), hideBalances)
            : "",
        colorClass: toneClass(undefined),
      };

  const badgeText =
    pnlPct === undefined
      ? formatPnlUsd(pnlChange)
      : `${formatPnlUsd(pnlChange)} (${formatSignedPct(pnlPct)})`;

  const metrics: ReadonlyArray<{ key: PortfolioMetric; label: string }> = [
    { key: "value", label: t`Account Value` },
    { key: "pnl", label: t`PNL` },
  ];

  return (
    <View className="px-gutter">
      <View className="px-0.5 pt-1.5">
        <View className="flex-row items-center gap-2">
          {metrics.map((m) => {
            const on = m.key === metric;
            return (
              <Pressable
                key={m.key}
                testID={`portfolio-metric-${m.key}`}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => setMetric(m.key)}
                hitSlop={8}
              >
                <Text
                  className={`text-body ${on ? "font-bold text-foreground" : "font-medium text-muted-foreground"}`}
                >
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hideBalances ? t`Show balances` : t`Hide balances`}
            accessibilityState={{ selected: hideBalances }}
            testID="portfolio-hide-pnl"
            onPress={() => setHideBalances(!hideBalances)}
            // 15px 图标 + 15 = 45pt 触达区，过 iOS 44pt 线；它是本屏唯一 Hide balances 入口。
            hitSlop={15}
            className="ml-0.5"
          >
            <Icon
              name={hideBalances ? "eye-off-outline" : "eye-outline"}
              size={15}
              color={colors.text3}
            />
          </Pressable>
        </View>
        <HeadlineNumber {...headline} />
        {/* 徽标行照稿只在 Account Value 指标下出现（PNL 指标下大数本身就是区间盈亏）。 */}
        {!isPnl && (
          <View className="mt-1 flex-row items-center gap-2">
            {history.status === "unavailable" && (
              <Text
                testID="portfolio-today-pnl-unavailable"
                className="text-body font-mono-bold text-text-3"
              >
                {t`Unavailable`}
              </Text>
            )}
            {history.status !== "unavailable" && summary === undefined && (
              <Text className="text-body font-mono-bold text-text-3">--</Text>
            )}
            {summary !== undefined && (
              <SignedText
                mono
                tone={pnlChangeTone}
                text={badgeText}
                masked={hideBalances}
                testID="portfolio-today-pnl"
              />
            )}
            <Text testID="portfolio-range-name" className="font-normal text-label text-text-3">
              {rangeName}
            </Text>
          </View>
        )}
      </View>

      <View className="mt-2.5">
        <MetricCurve history={history} rangeKey={rangeKey} metric={metric} color={curveColor} />
        {/* 区间切换照稿 portfolio-tabs.jsx `MPFRangePills` —— 不是共享 Segmented（那是带轨的档）：
            稿是纯文字档，无底色，激活只换 text + mono 700，未激活 text3 + mono 500。 */}
        <View className="mt-1.5 flex-row gap-1">
          {rangeKeys.map((key) => {
            const on = key === rangeKey;
            return (
              <Pressable
                key={key}
                testID={`portfolio-range-${key}`}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => onRangeChange(key)}
                className="rounded-sm px-[11px] py-[5px]"
              >
                <Text
                  className={`text-caption ${on ? "font-mono-bold text-foreground" : "font-mono-medium text-text-3"}`}
                >
                  {key === "All" ? t`All` : key}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}
