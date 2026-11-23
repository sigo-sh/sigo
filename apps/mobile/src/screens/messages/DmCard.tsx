// 私信分享卡片（SIGLA-2145，mobile）：快照 + 「实时」入口。卡内数字全部来自发送那一刻的载荷，
// 不订阅行情（ADR-0083：卡片不是金融权威）。样式沿用 mobile 语义 token，照稿还原归 SIGLA-2150。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import {
  formatDateTime,
  formatOfficialQuote,
  formatPercent,
  formatSignedPercent,
  withThousands,
} from "@sigla/shared-kernel";
import type { DmCard as DmCardModel } from "@sigla/social";
import { dmCardDerivedOf, isUnpublishedStrategyCard } from "@sigla/social/shell";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, Tag, toneClass } from "../../ui";

function signedPercent(value: string | null): string | null {
  return value === null ? null : `${withThousands(formatSignedPercent(value, 2))}%`;
}

function percent(value: string | null, decimals = 2): string | null {
  return value === null ? null : `${withThousands(formatPercent(value, decimals))}%`;
}

interface Row {
  readonly label: string;
  readonly value: string;
  readonly tone?: "long" | "short" | null;
}

export function DmCard({
  card,
  onOpen,
}: {
  readonly card: DmCardModel;
  /** 「实时」入口；导航归页面（卡片本身不依赖 expo-router，测试无需 mock 导航）。 */
  readonly onOpen?: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const derived = dmCardDerivedOf(card);
  const p = card.payload;
  let kind = "";
  switch (p.kind) {
    case "position":
      kind = t`Position`;
      break;
    case "order":
      kind = t({ message: "Order", context: "order-noun" });
      break;
    case "strategy":
      kind = t`Strategy`;
      break;
    case "bot_run":
      kind = t`Bot Run`;
      break;
    case "market":
      kind = t`Market`;
      break;
  }
  const unpublished = isUnpublishedStrategyCard(card);
  let rows: Row[] = [];
  switch (p.kind) {
    case "position":
      rows = [
        { label: t`Market`, value: p.displayName },
        { label: t`Side`, value: p.isLong ? t`Long` : t`Short` },
        { label: t`Leverage`, value: `${String(p.leverage)}×` },
        ...(derived.roeSignedPct === null
          ? []
          : [
              {
                label: t`ROE`,
                value: `${withThousands(formatSignedPercent(derived.roeSignedPct, 1))}%`,
                tone: derived.roeSignedPct.startsWith("-") ? "short" : "long",
              } as Row,
            ]),
        ...(p.entryPrice === null
          ? []
          : [
              {
                label: t({ message: "Entry", context: "position-entry-price" }),
                value: formatOfficialQuote(p.entryPrice),
              } as Row,
            ]),
        ...(p.markPrice === null
          ? []
          : [{ label: t`Mark`, value: formatOfficialQuote(p.markPrice) } as Row]),
      ];
      break;
    case "order":
      rows = [
        { label: t`Market`, value: p.displayName },
        { label: t`Side`, value: p.directionLabel, tone: p.isBuy ? "long" : "short" },
        { label: t`Type`, value: p.orderType },
        {
          label: t`Size`,
          value: p.closesEntirePosition ? t`Close Position` : withThousands(p.size),
        },
        ...(p.price === null
          ? []
          : [{ label: t`Price`, value: formatOfficialQuote(p.price) } as Row]),
        ...(derived.notional === null
          ? []
          : [
              {
                label: t`Order value`,
                value: `${formatOfficialQuote(derived.notional)} USDC`,
              } as Row,
            ]),
        ...(p.triggerPrice === null
          ? []
          : [
              {
                label: t({ message: "Trigger", context: "trigger-price" }),
                value: formatOfficialQuote(p.triggerPrice),
              } as Row,
            ]),
      ];
      break;
    case "strategy":
      rows = [
        { label: t`Strategy`, value: p.title },
        { label: t`Version`, value: `v${String(p.versionNumber)}` },
        ...(p.authorName === null ? [] : [{ label: t`By`, value: p.authorName } as Row]),
        ...(p.backtestReturnPct === null
          ? []
          : [
              {
                label: t`Backtest return`,
                value: signedPercent(p.backtestReturnPct) ?? "—",
                tone: p.backtestReturnPct.startsWith("-") ? "short" : "long",
              } as Row,
            ]),
        ...(p.backtestMaxDrawdownPct === null
          ? []
          : [
              {
                label: t`Max drawdown`,
                value: percent(p.backtestMaxDrawdownPct) ?? "—",
              } as Row,
            ]),
        ...(p.backtestTrades === null
          ? []
          : [
              {
                label: t({ message: "Trades", context: "trade-count" }),
                value: withThousands(String(p.backtestTrades)),
              } as Row,
            ]),
      ];
      break;
    case "bot_run":
      rows = [
        { label: t`Bot`, value: p.botName },
        { label: t`Run`, value: p.title },
        { label: t`Status`, value: p.status },
        ...(p.model === null ? [] : [{ label: t`Model`, value: p.model } as Row]),
        ...(derived.totalTokens === null
          ? []
          : [{ label: t`Tokens`, value: withThousands(String(derived.totalTokens)) } as Row]),
        ...(p.costUsd === null
          ? []
          : [
              {
                label: t`Est. cost`,
                value: `${withThousands(formatPercent(p.costUsd, 4))} USD`,
              } as Row,
            ]),
      ];
      break;
    case "market":
      rows = [
        { label: t`Market`, value: p.displayName },
        { label: t`Mark`, value: formatOfficialQuote(p.markPrice) },
        { label: t`Oracle`, value: formatOfficialQuote(p.oraclePrice) },
        ...(p.change24hPct === null
          ? []
          : [
              {
                label: t`24h change`,
                value: signedPercent(p.change24hPct) ?? "—",
                tone: p.change24hPct.startsWith("-") ? "short" : "long",
              } as Row,
            ]),
        ...(p.fundingRatePct === null
          ? []
          : [{ label: t`Funding`, value: percent(p.fundingRatePct, 4) ?? "—" } as Row]),
        ...(p.volume24hUsd === null
          ? []
          : [{ label: t`24h volume`, value: `$${formatOfficialQuote(p.volume24hUsd)}` } as Row]),
        ...(p.openInterestUsd === null
          ? []
          : [
              {
                label: t`Open interest`,
                value: `$${formatOfficialQuote(p.openInterestUsd)}`,
              } as Row,
            ]),
      ];
      break;
  }
  return (
    <View
      testID="dm-card"
      accessibilityLabel={kind}
      className={`border-hair bg-fill-2 w-[min(100%,320px)] gap-2 rounded-card border p-3 ${
        unpublished ? "opacity-90" : ""
      }`}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-label text-muted-foreground font-semibold">{kind}</Text>
        {unpublished && <Tag>{t`Unpublished`}</Tag>}
      </View>
      <View className="gap-1">
        {rows.map((row) => (
          <View key={row.label} className="flex-row items-baseline justify-between gap-3">
            <Text className="text-label text-muted-foreground shrink-0">{row.label}</Text>
            <Text
              numberOfLines={1}
              className={`min-w-0 shrink text-right text-body ${
                row.tone === undefined || row.tone === null ? "" : toneClass(row.tone)
              }`}
            >
              {row.value}
            </Text>
          </View>
        ))}
      </View>
      <View className="border-hair flex-row items-center justify-between gap-2 border-t pt-2">
        <Text className="text-caption text-muted-foreground">
          {t`Snapshot`} · {formatDateTime(Date.parse(p.snapshotAt), i18n.locale)}
        </Text>
        {unpublished ? (
          <Text className="text-caption text-muted-foreground">{t`No live page`}</Text>
        ) : (
          <Pressable
            accessibilityRole="link"
            testID="dm-card-live"
            onPress={onOpen}
            className="flex-row items-center gap-0.5 active:opacity-60"
          >
            <Text className="text-caption text-primary font-medium">{t`View live`}</Text>
            <Icon name="chevron-forward" size={11} color={colors.text3} />
          </Pressable>
        )}
      </View>
      <Text className="text-caption text-muted-foreground">{t`Snapshot, not live data.`}</Text>
    </View>
  );
}
