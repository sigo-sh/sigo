// 个人主页「交易表现」区（SIGLA-2088，ADR-0247）：账户总值 + 24H 变化、PnL 曲线 + 区间档、三项表现、
// 未平仓（永续 + 现货）/ 已平仓。数据按地址直读 HL；与 Account 页同读模型（`useAccountSummarySource` 的
// 总值与历史、`summarizePortfolioHistory` 的区间摘要），这里只格式化 + 着色，不做业务派生。
//
// 四态里属于本区的三态：本人 / 他人公开 → 正常；无交易 → 空态（本人给「和 Bot 聊开第一笔」）；
// 他人未公开由 `PublicUserScreen` 直接放占位，不会渲染本区（也就不会读 HL）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import {
  useAccountSummarySource,
  useProfileTradingActivity,
  type AccountSummaryRead,
  type AccountSummarySnapshot,
  type PortfolioRangeKey,
  type ProfileTradingActivity,
} from "@sigla/portfolio";
import {
  formatPct,
  hasNoTrades,
  numberForChart,
  PORTFOLIO_RANGE_OPTIONS,
  rangeSnapshotOf,
  rangeSummaryOf,
} from "@sigla/portfolio/shell";
import { safeBN, type Address } from "@sigla/shared-kernel";

import { formatOfficialUsd, pnlTone } from "../../../platform/format/usd";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  AreaCurve,
  Button,
  Coin,
  Icon,
  Skeleton,
  Stat,
  toneClass,
  type SignedTone,
} from "../../../ui";
import { formatPnlUsd, formatSignedPct } from "../../portfolio/format";

type PositionTab = "open" | "closed";

/** 区间档标签照稿（1D / 1W / 1M / All），键沿用 Account 页的 24H / 7D / 30D / All。 */
const RANGE_LABEL: Record<PortfolioRangeKey, string> = {
  "24H": "1D",
  "7D": "1W",
  "30D": "1M",
  All: "All",
};

export function ProfileTradingSection({
  address,
  isSelf,
  emptyVariant = "user",
  onChatWithBot,
}: {
  readonly address: Address;
  readonly isSelf: boolean;
  /** 空态文案：个人主页的「@user 没交易过」/ 匿名地址的「这个地址没交易过」。 */
  readonly emptyVariant?: "user" | "address";
  /** 本人无交易时的「和 Bot 聊开第一笔」；匿名地址页不传。 */
  readonly onChatWithBot?: () => void;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const { read } = useAccountSummarySource(address, demand);
  const activity = useProfileTradingActivity(address, demand);
  const noTrades = hasNoTrades(activity);
  const [rangeKey, setRangeKey] = useState<PortfolioRangeKey>("30D");
  const [tab, setTab] = useState<PositionTab>("open");

  const snapshot = read.kind === "ready" || read.kind === "degraded" ? read.snapshot : undefined;
  const history = snapshot?.history;
  const balances = snapshot?.balances;

  if (read.kind === "error" || read.kind === "unavailable") {
    return (
      <View className="px-gutter pt-4" testID="profile-trading-unavailable">
        <Text className="text-body text-muted-foreground">{t`Trading stats are unavailable right now.`}</Text>
        {read.kind === "error" && (
          <Button variant="secondary" size="small" onPress={read.retry} className="mt-3 self-start">
            {t`Retry`}
          </Button>
        )}
      </View>
    );
  }

  if (noTrades)
    return (
      <EmptyTrades isSelf={isSelf} emptyVariant={emptyVariant} onChatWithBot={onChatWithBot} />
    );

  return (
    <View testID="profile-trading">
      <AccountValue read={read} balances={balances} history={history} />
      <PnlCurve history={history} rangeKey={rangeKey} onRangeChange={setRangeKey} />
      <PerformanceStats history={history} trades30d={activity.trades30d} />
      <PositionsList activity={activity} tab={tab} onTabChange={setTab} />
    </View>
  );
}

function EmptyTrades({
  isSelf,
  emptyVariant,
  onChatWithBot,
}: {
  readonly isSelf: boolean;
  readonly emptyVariant: "user" | "address";
  readonly onChatWithBot: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <View
      testID="profile-trading-empty"
      className="mx-gutter mt-6 items-center gap-2.5 rounded-card bg-fill px-5 py-7"
    >
      <Icon name="chatbubbles-outline" size={32} color={colors.mutedForeground} />
      <Text className="text-title font-bold text-foreground">{t`No trades yet`}</Text>
      {isSelf ? (
        <>
          <Text className="text-center text-body text-muted-foreground">
            {t`Tell your Bot what you want to trade. It sets up the order and you confirm.`}
          </Text>
          {onChatWithBot !== undefined && (
            <Button
              testID="profile-chat-with-bot"
              variant="primary"
              size="regular"
              leftIcon="chatbubbles-outline"
              onPress={onChatWithBot}
            >
              {t`Chat with Bot to start`}
            </Button>
          )}
        </>
      ) : (
        <Text className="text-center text-body text-muted-foreground">
          {emptyVariant === "address"
            ? t`This address hasn’t traded on Hyperliquid yet.`
            : t`Hasn’t traded on Hyperliquid yet.`}
        </Text>
      )}
    </View>
  );
}

function AccountValue({
  read,
  balances,
  history,
}: {
  readonly read: AccountSummaryRead;
  readonly balances: AccountSummarySnapshot["balances"] | undefined;
  readonly history: AccountSummarySnapshot["history"] | undefined;
}) {
  const { t } = useLingui();
  const dayChange = rangeSummaryOf(history?.status === "ready" ? history.value : undefined, "24H");
  const change = dayChange ? safeBN(dayChange.pnlChangeUsdc) : undefined;
  const changePct =
    dayChange?.pnlChangePct !== undefined ? safeBN(dayChange.pnlChangePct) : undefined;
  const loading = read.kind === "loading" || balances?.status === "loading";
  return (
    <View className="px-gutter pt-4">
      <Text className="text-label font-bold text-foreground">{t`Account Value`}</Text>
      {loading ? (
        <Skeleton
          testID="profile-value-loading"
          className="mt-1 w-48 rounded-md"
          matchText="text-display-lg"
        />
      ) : (
        <Text
          testID="profile-account-value"
          className="mt-1 font-mono-bold text-display-lg tracking-tight text-foreground"
        >
          {balances?.status === "ready"
            ? formatOfficialUsd(balances.value.totalEquityUsdc)
            : t`Unavailable`}
        </Text>
      )}
      {change !== undefined && (
        <View className="flex-row items-center gap-1.5">
          <Text
            testID="profile-day-change"
            className={`font-mono-bold text-label ${toneClass(pnlTone(change))}`}
          >
            {changePct === undefined
              ? formatPnlUsd(change)
              : `${formatPnlUsd(change)} (${formatSignedPct(changePct)})`}
          </Text>
          <Text className="text-label text-text-3">{t`24H`}</Text>
        </View>
      )}
    </View>
  );
}

function PnlCurve({
  history,
  rangeKey,
  onRangeChange,
}: {
  readonly history: AccountSummarySnapshot["history"] | undefined;
  readonly rangeKey: PortfolioRangeKey;
  readonly onRangeChange: (key: PortfolioRangeKey) => void;
}) {
  const { keys: rangeKeys } = PORTFOLIO_RANGE_OPTIONS;
  const { t } = useLingui();
  const colors = useThemeColors();
  const readyHistory = history?.status === "ready" ? history.value : undefined;
  const summary = rangeSummaryOf(readyHistory, rangeKey);
  const rangeSnapshot = rangeSnapshotOf(readyHistory, rangeKey);
  const pnl = summary ? safeBN(summary.pnlChangeUsdc) : undefined;
  const tone = pnlTone(pnl);
  const series = rangeSnapshot?.pnlHistory;
  const values = (series ?? []).map((p) => numberForChart(p.value));
  return (
    <View className="px-gutter pt-[18px]">
      <View className="flex-row items-baseline justify-between">
        <Text className="text-body text-muted-foreground">{`${t`PnL`} · ${RANGE_LABEL[rangeKey]}`}</Text>
        <Text testID="profile-range-pnl" className={`font-mono-bold text-body ${toneClass(tone)}`}>
          {history?.status === "ready" ? formatPnlUsd(pnl) : "--"}
        </Text>
      </View>
      <View className="mt-2">
        {history === undefined || history.status === "loading" ? (
          <Skeleton testID="profile-curve-loading" className="h-[120px] rounded-card" />
        ) : values.length === 0 ? (
          <View className="h-[120px] items-center justify-center rounded-card bg-fill-3">
            <Text className="text-label text-text-3">
              {history.status === "unavailable" ? t`Chart unavailable` : t`No history yet`}
            </Text>
          </View>
        ) : (
          <AreaCurve
            values={values}
            color={tone === "short" ? colors.short : colors.long}
            height={120}
          />
        )}
      </View>
      <View className="mt-2 flex-row gap-1.5">
        {rangeKeys.map((key) => {
          const on = key === rangeKey;
          return (
            <Pressable
              key={key}
              testID={`profile-range-${key}`}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => onRangeChange(key)}
              className={`rounded-full px-2.5 py-1.5 ${on ? "bg-fill-2" : ""}`}
            >
              <Text
                className={`font-mono-medium text-label ${on ? "font-bold text-foreground" : "text-text-3"}`}
              >
                {RANGE_LABEL[key]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function PerformanceStats({
  history,
  trades30d,
}: {
  readonly history: AccountSummarySnapshot["history"] | undefined;
  readonly trades30d: number | undefined;
}) {
  const { t } = useLingui();
  const monthly = rangeSummaryOf(history?.status === "ready" ? history.value : undefined, "30D");
  return (
    <View className="flex-row gap-2 px-gutter pt-4" testID="profile-stats">
      <Stat
        variant="card"
        size="sm"
        mono
        label={t`Volume 30D`}
        value={monthly ? formatOfficialUsd(safeBN(monthly.volumeUsdc)) : "--"}
        className="flex-1"
      />
      <Stat
        variant="card"
        size="sm"
        mono
        label={t`Max Drawdown`}
        value={monthly ? formatPct(safeBN(monthly.maxDrawdownPct)) : "--"}
        className="flex-1"
      />
      <Stat
        variant="card"
        size="sm"
        mono
        label={t`Trades 30D`}
        value={trades30d === undefined ? "--" : String(trades30d)}
        className="flex-1"
      />
    </View>
  );
}

function PositionsList({
  activity,
  tab,
  onTabChange,
}: {
  readonly activity: ProfileTradingActivity;
  readonly tab: PositionTab;
  readonly onTabChange: (tab: PositionTab) => void;
}) {
  const { t } = useLingui();
  const openCount = activity.perps.rows.length + activity.spot.rows.length;
  const tabs: ReadonlyArray<{ key: PositionTab; label: string }> = [
    {
      key: "open",
      label: `${t({ message: "Open", context: "position-filter" })} · ${String(openCount)}`,
    },
    { key: "closed", label: t`Closed` },
  ];
  return (
    <View testID="profile-positions">
      <View className="flex-row gap-2 px-gutter pb-1 pt-[22px]">
        {tabs.map((item) => {
          const on = item.key === tab;
          return (
            <Pressable
              key={item.key}
              testID={`profile-tab-${item.key}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => onTabChange(item.key)}
              className={`h-[34px] justify-center rounded-full px-3.5 ${on ? "bg-foreground" : "bg-fill-2"}`}
            >
              <Text
                className={`text-body font-bold ${on ? "text-background" : "text-muted-foreground"}`}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {tab === "open" ? <OpenRows activity={activity} /> : <ClosedRows activity={activity} />}
    </View>
  );
}

function StatusLine({
  status,
  emptyText,
}: {
  readonly status: "loading" | "error" | "ready";
  readonly emptyText: string;
}) {
  const { t } = useLingui();
  return (
    <Text className="px-gutter py-6 text-center text-body text-muted-foreground">
      {status === "loading" ? t`Loading…` : status === "error" ? t`Unavailable` : emptyText}
    </Text>
  );
}

function OpenRows({ activity }: { readonly activity: ProfileTradingActivity }) {
  const { t } = useLingui();
  const rows = activity.perps.rows.length + activity.spot.rows.length;
  if (rows === 0) {
    const status = activity.perps.status === "ready" ? activity.spot.status : activity.perps.status;
    return <StatusLine status={status} emptyText={t`No open positions`} />;
  }
  return (
    <View>
      {activity.perps.rows.map((row) => (
        <PositionRow
          key={`perp-${row.id}`}
          testID={`profile-open-${row.coin}`}
          coin={row.coin}
          title={row.coin}
          badge={`${row.leverage} ${row.side === "long" ? t`Long` : t`Short`}`}
          badgeTone={row.side === "long" ? "long" : "short"}
          sub={`${row.size} ${row.coin} · ${t`Perp`}`}
          value={row.value}
          pnl={row.pnl}
          pnlTone={signedToneOf(row.pnlTone)}
        />
      ))}
      {activity.spot.rows.map((row) => (
        <PositionRow
          key={`spot-${row.id}`}
          testID={`profile-open-${row.coin}-spot`}
          coin={row.coin}
          title={row.coin}
          badge={t`Spot`}
          sub={`${row.total ?? "--"} ${row.coin}`}
          value={row.value ?? "--"}
          pnl={row.pnl ?? undefined}
          pnlTone={signedToneOf(row.pnlTone)}
        />
      ))}
    </View>
  );
}

function ClosedRows({ activity }: { readonly activity: ProfileTradingActivity }) {
  const { t, i18n } = useLingui();
  const { rows, status } = activity.closed;
  if (rows.length === 0) return <StatusLine status={status} emptyText={t`No closed trades`} />;
  return (
    <View>
      {rows.map((row) => (
        <PositionRow
          key={row.key}
          testID={`profile-closed-${row.key}`}
          coin={row.coin}
          title={row.coin}
          badge={`${row.side === "long" ? t`Long` : t`Short`} · ${t`closed`}`}
          badgeTone={row.side === "long" ? "long" : "short"}
          sub={i18n.date(new Date(row.timestamp), { dateStyle: "medium" })}
          value={formatOfficialUsd(row.valueUsdc)}
          pnl={formatPnlUsd(row.pnlUsdc)}
          pnlTone={pnlTone(row.pnlUsdc)}
        />
      ))}
    </View>
  );
}

function PositionRow({
  testID,
  coin,
  title,
  badge,
  badgeTone,
  sub,
  value,
  pnl,
  pnlTone: rowTone,
}: {
  readonly testID: string;
  readonly coin: string;
  readonly title: string;
  readonly badge: string;
  readonly badgeTone?: SignedTone;
  readonly sub: string;
  readonly value: string;
  readonly pnl: string | undefined;
  readonly pnlTone: SignedTone;
}) {
  return (
    <View
      testID={testID}
      className="flex-row items-center gap-3 border-b border-hair px-gutter py-3"
    >
      <Coin sym={coin} size={36} />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <Text className="text-body font-bold text-foreground">{title}</Text>
          <Text className={`font-mono-medium text-caption ${toneClass(badgeTone ?? "neutral")}`}>
            {badge}
          </Text>
        </View>
        <Text className="font-mono text-caption text-muted-foreground">{sub}</Text>
      </View>
      <View className="items-end gap-0.5">
        <Text className="font-mono-medium text-body text-foreground">{value}</Text>
        {pnl !== undefined && (
          <Text className={`font-mono-medium text-caption ${toneClass(rowTone)}`}>{pnl}</Text>
        )}
      </View>
    </View>
  );
}

/** 读模型的涨跌三态（up/down/neutral）→ 文字语义色（toneClass 的 tone 轴）。 */
function signedToneOf(tone: "up" | "down" | "neutral"): SignedTone {
  return tone === "up" ? "long" : tone === "down" ? "short" : "neutral";
}
