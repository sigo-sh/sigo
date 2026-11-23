// 统一搜索里的交易员行与地址直达卡（ADR-0251 稿 mobile-search · traders / address）。
// 行右侧：有公开地址 = 30D PnL；Sigla 用户未公开 = 粉丝数，不出任何交易数字。
// 地址卡：Sigla 公开用户显示头像用户名，否则短地址 + 账户价值 + 30D PnL。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import { formatSignedOfficialUsd, safeBN, valueSignTone } from "@sigla/shared-kernel";
import type { TraderSearchRow } from "@sigla/users";
import { shortTraderAddress, traderAvatarOf } from "@sigla/users/shell";

import { UserAvatar } from "../../screens/users/UserAvatar";
import { Icon, SignedText } from "../../ui";
import { trendTone } from "../format/signedTone";
import { useThemeColors } from "../theme/useThemeColors";

export function TraderHint({ hint }: { readonly hint: "users" | "address" }) {
  const { t } = useLingui();
  return (
    <Text className="px-gutter pt-[10px] text-caption leading-4 text-text-3">
      {hint === "users"
        ? t`@ searches people only. Paste a full 0x address to open any Hyperliquid trader.`
        : t`Any address opens — Sigla account or not. A Sigla name shows only if its owner made their trading public.`}
    </Text>
  );
}

/** 搜索某个交易员行：有公开地址 → 30D PnL；Sigla 用户未公开 → 粉丝数，不出任何交易数字。 */
export function TraderSearchResultRow({
  row,
  onPress,
}: {
  readonly row: TraderSearchRow;
  readonly onPress: (row: TraderSearchRow) => void;
}) {
  const { t, i18n } = useLingui();
  // 公开了地址的 Sigla 用户取其钱包地址，否则取行地址（无资料时二者同一）。
  const shortAddress = shortTraderAddress(row.user?.walletAddress ?? row.address);
  const avatar = traderAvatarOf(row.user?.avatar);
  const name =
    row.user === null
      ? (row.leaderboardName ?? shortAddress)
      : (row.user.displayName ?? row.user.username);
  const subline =
    row.user === null
      ? `${shortAddress} · ${t`Not on Sigla`}`
      : row.user.walletAddress === undefined
        ? `@${row.user.username}`
        : `@${row.user.username} · ${shortAddress}`;
  const pnl = row.address !== null && row.monthPnl !== null ? safeBN(row.monthPnl) : null;
  // 公开地址但榜单还没覆盖 ⇒ 不拿粉丝数顶替交易数字（AC：粉丝数只给「未公开」的用户）。
  const followerCount =
    row.user !== null && row.user.walletAddress === undefined ? row.user.followerCount : null;
  return (
    <Pressable
      testID={`market-search-trader-${row.address ?? row.user?.userId ?? name}`}
      accessibilityRole="link"
      accessibilityLabel={i18n._(msg({ message: `Open trader ${ph({ trader: name })}` }))}
      onPress={() => onPress(row)}
      className="flex-row items-center gap-[12px] border-b border-hair px-gutter py-[10px] active:bg-fill-2"
    >
      <UserAvatar avatar={avatar} size={32} testID="market-search-trader-avatar" />
      <View className="min-w-0 flex-1 gap-[2px]">
        <Text numberOfLines={1} className="text-title font-bold text-foreground">
          {name}
        </Text>
        <Text numberOfLines={1} className="text-caption text-muted-foreground">
          {subline}
        </Text>
      </View>
      {pnl !== null ? (
        <View className="shrink-0 items-end">
          <SignedText
            testID="market-search-trader-pnl"
            text={formatSignedOfficialUsd(pnl)}
            tone={trendTone(valueSignTone(pnl))}
            size="sm"
            mono
            numberOfLines={1}
          />
          <Text className="mt-[2px] text-caption text-muted-foreground">{t`30D PnL`}</Text>
        </View>
      ) : followerCount !== null ? (
        <Text numberOfLines={1} className="shrink-0 text-caption text-muted-foreground">
          <Plural value={followerCount} one="# follower" other="# followers" />
        </Text>
      ) : null}
    </Pressable>
  );
}

/** 完整地址直达卡：Sigla 公开用户显示头像用户名，否则短地址 + 账户价值 + 30D PnL。 */
export function TraderAddressCard({
  row,
  onPress,
}: {
  readonly row: TraderSearchRow;
  readonly onPress: (row: TraderSearchRow) => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const address = row.user?.walletAddress ?? row.address ?? "";
  const shortAddress = shortTraderAddress(address);
  const avatar = traderAvatarOf(row.user?.avatar);
  const name =
    row.user === null
      ? (row.leaderboardName ?? shortAddress)
      : (row.user.displayName ?? row.user.username);
  const subline =
    row.user === null
      ? `${shortAddress} · ${t`Not on Sigla`}`
      : `@${row.user.username} · ${shortAddress}`;
  const accountValue = row.accountValue === null ? null : safeBN(row.accountValue);
  const pnl = row.monthPnl === null ? null : safeBN(row.monthPnl);
  const valueText = accountValue === null ? null : formatSignedOfficialUsd(accountValue);
  const pnlText = pnl === null ? null : formatSignedOfficialUsd(pnl);
  return (
    <Pressable
      testID="market-search-address-card"
      accessibilityRole="link"
      accessibilityLabel={i18n._(msg({ message: `Open trader ${ph({ trader: name })}` }))}
      onPress={() => onPress(row)}
      className="mx-gutter mt-[8px] flex-row items-center gap-[12px] rounded-card bg-card p-[14px] active:bg-fill-2"
    >
      <UserAvatar avatar={avatar} size={44} testID="market-search-address-avatar" />
      <View className="min-w-0 flex-1 gap-[3px]">
        <Text numberOfLines={1} className="text-title-lg font-bold text-foreground">
          {name}
        </Text>
        <Text numberOfLines={1} className="text-caption text-muted-foreground">
          {subline}
        </Text>
        {valueText !== null && pnlText !== null && pnl !== null ? (
          <View className="flex-row flex-wrap items-center gap-[10px]">
            <Text className="font-mono text-caption text-foreground">
              {i18n._(msg({ message: `${valueText} value` }))}
            </Text>
            <SignedText
              testID="market-search-address-pnl"
              text={i18n._(msg({ message: `${pnlText} 30D` }))}
              tone={trendTone(valueSignTone(pnl))}
              size="sm"
              mono
              numberOfLines={1}
            />
          </View>
        ) : null}
      </View>
      <Icon accessible={false} name="chevron-forward" size={16} color={colors.text3} />
    </Pressable>
  );
}
