// 匿名地址交易员页资料区（稿 mobile-profile viewer=anonymous）：默认头像、标题（Leaderboard 名 / 短地址）、
// Not on Sigla、可复制地址；上榜时给排名徽章（点进 Leaderboard），有链上记录时给首笔成交月份。
// 本人形态：去掉问 Bot / 收藏 / Not on Sigla，动作区换成「Set up username」（只在个人资料能力可用时出）。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { shortenAddress, type Address } from "@sigla/shared-kernel";
import { useUserSession } from "@sigla/users";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { useUserProfileEntryAvailable } from "../../../platform/users/useUserProfileEntryAvailable";
import { Button, Icon, useCopy } from "../../../ui";
import { LeaderboardRankBadge } from "../../leaderboard/LeaderboardRows";
import { AskBotAboutTrader } from "../../users/AskBotAboutTrader";
import { UserAvatar } from "../../users/UserAvatar";
import { TraderWatchButton } from "./TraderWatchButton";

export function TraderIdentity({
  address,
  title,
  rank,
  firstTradeAt,
  isSelf,
}: {
  readonly address: Address;
  /** Leaderboard displayName 优先，没有则短地址。 */
  readonly title: string;
  /** 30D PnL 排名；未上榜为 undefined。 */
  readonly rank: number | undefined;
  /** 链上最早记录的时间戳；没有记录时不显示。 */
  readonly firstTradeAt: number | undefined;
  /** 页面地址 = 当前账户地址。 */
  readonly isSelf: boolean;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const { copy, isCopied } = useCopy();
  const firstTrade = firstTradeAt === undefined ? undefined : new Date(firstTradeAt);

  return (
    <View className="px-gutter pt-2" testID="trader-identity">
      <View className="flex-row items-end justify-between">
        <UserAvatar
          avatar={{ kind: "preset", id: "default" }}
          address={isSelf ? address : undefined}
          size={76}
          testID="trader-avatar"
        />
        {isSelf ? (
          <SelfSetUpUsername />
        ) : (
          // 关系操作：问 Bot + 收藏（匿名地址没有 Sigla 身份，用收藏代替关注）
          <View className="flex-row items-center gap-2">
            <AskBotAboutTrader address={address} testID="trader-ask-bot" />
            <TraderWatchButton address={address} />
          </View>
        )}
      </View>
      <Text testID="trader-name" className="mt-3 text-title-lg font-extrabold text-foreground">
        {title}
      </Text>
      <View className="mt-0.5 flex-row items-center gap-2">
        {!isSelf && (
          <View
            testID="trader-not-on-sigla"
            className="h-[22px] items-center justify-center rounded-full border border-hair px-2"
          >
            <Text className="text-caption font-semibold text-muted-foreground">
              {t`Not on Sigla`}
            </Text>
          </View>
        )}
        <Pressable
          testID="trader-copy-address"
          accessibilityRole="button"
          accessibilityLabel={t`Copy address`}
          onPress={() => copy(address)}
          className="h-[22px] flex-row items-center gap-1 rounded-full bg-fill-2 px-2"
        >
          <Text className="font-mono text-caption text-muted-foreground">
            {isCopied(address) ? t`Copied` : shortenAddress(address)}
          </Text>
          <Icon name="copy-outline" size={12} color={colors.mutedForeground} />
        </Pressable>
      </View>
      {(rank !== undefined || firstTrade !== undefined) && (
        <View className="mt-2.5 flex-row flex-wrap items-center gap-x-3.5 gap-y-1">
          {rank !== undefined && (
            <Pressable
              testID="trader-rank"
              accessibilityRole="link"
              onPress={() => router.push("/leaderboard")}
              className="flex-row items-center gap-1.5"
            >
              <LeaderboardRankBadge rank={rank} />
              <Text className="text-label text-muted-foreground">{t`Leaderboard · 30D PnL`}</Text>
            </Pressable>
          )}
          {firstTrade !== undefined && (
            <View className="flex-row items-center gap-1">
              <Icon name="time-outline" size={14} color={colors.mutedForeground} />
              <Text testID="trader-first-trade" className="text-label text-muted-foreground">
                {i18n._(
                  msg({
                    message: `First trade ${ph({ month: i18n.date(firstTrade, { month: "short", year: "numeric" }) })}`,
                  }),
                )}
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

/**
 * 本人还没设 username：有会话直接进设名页，没会话先进 `/users/me` 走登录（同公开主页的设名入口）。
 * 个人资料能力不可用（mainnet / Android）时不出，免得点进一个没反应的页面。
 */
function SelfSetUpUsername() {
  const { t } = useLingui();
  const router = useRouter();
  const session = useUserSession();
  const available = useUserProfileEntryAvailable();
  if (!available) return null;
  return (
    <Button
      testID="trader-setup-username"
      size="small"
      onPress={() =>
        router.push(
          session.sessionPresent
            ? { pathname: "/profile/username", params: { returnTo: "previous" } }
            : "/users/me",
        )
      }
    >{t`Set up username`}</Button>
  );
}
