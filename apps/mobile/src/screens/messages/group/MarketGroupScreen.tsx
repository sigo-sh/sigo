// 市场的自动群链接（ADR-0280 §4，SIGLA-2298）：`/groups/market/<market>`（`perp:<coin>` / `spot:<tokenId>` /
// `outcome:<id>`）。已落地（活着 / 归档）的直接换到群页；虚群只显示群名与「成为第一个加入的人」，加入即落地并进群页。
// 未登录点加入走群页同一条懒登录。虚群面板照 `mobile-group-first` 稿 virtual（SIGLA-2335）：56px 币种图标 +
// 一句说明 + accent 主按钮。
import { useEffect } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useDmSession, useMarketGroup } from "@sigla/social";
import { marketGroupAvatarOf } from "@sigla/social/shell";

import { ThreadSkeleton } from "../../../platform/chat/ThreadSkeleton";
import { notify } from "../../../platform/feedback/feedback";
import { useGroupGuestLogin } from "../../../platform/social/useGroupGuestLogin";
import { Button, Header, Screen, StatePanel } from "../../../ui";
import { GroupListAvatar } from "../GroupListAvatar";

export function MarketGroupScreen() {
  const { t, i18n } = useLingui();
  const params = useLocalSearchParams<{ market?: string | string[] }>();
  const market = typeof params.market === "string" ? params.market : "";
  const router = useRouter();
  const session = useDmSession();
  const onLogin = useGroupGuestLogin();
  const entry = useMarketGroup(market);
  const group = entry.group;
  const groupId = group?.groupId ?? null;
  const name = group?.name ?? "";

  // 已落地的群：换成群页（替换栈顶，返回不会落回这个中转屏）。外部系统 = 导航栈。
  useEffect(() => {
    if (groupId !== null) router.replace({ pathname: "/groups/[groupId]", params: { groupId } });
  }, [groupId, router]);

  const join = () => {
    if (session === null) {
      onLogin();
      return;
    }
    void entry.join().then((result) => {
      if ("groupId" in result) {
        router.replace({ pathname: "/groups/[groupId]", params: { groupId: result.groupId } });
        return;
      }
      if (result.error === "USERNAME_REQUIRED")
        notify(t`Set a username before joining groups.`, "error");
      else if (result.error === "BANNED") notify(t`You’re banned from this group.`, "error");
      else notify(t`Couldn’t join this group. Try again.`, "error");
    });
  };

  return (
    <Screen surface="chat" underHeader testID="market-group-screen">
      <Header title={group?.name ?? t`Group`} border={false} />
      {entry.status === "loading" || groupId !== null ? (
        <ThreadSkeleton testID="group-thread-skeleton" insetTop={0} insetBottom={0} />
      ) : entry.status === "error" ? (
        <StatePanel
          testID="group-error"
          fill
          tone="short"
          message={t`Couldn’t open this group. Check your connection and try again.`}
          retryLabel={t`Try again`}
          onRetry={entry.reload}
        />
      ) : group === null || group.state === "none" ? (
        <StatePanel testID="group-not-found" fill message={t`This market doesn’t have a group.`} />
      ) : (
        <View
          testID="market-group-virtual"
          className="flex-1 items-center justify-center gap-3 px-8 pb-28"
        >
          <GroupListAvatar view={marketGroupAvatarOf(market, name)} size={56} />
          <Text className="text-center text-body text-muted-foreground">
            {i18n._(
              msg({
                message: `No one has joined the ${ph({ name })} group yet. Be the first to join.`,
              }),
            )}
          </Text>
          <Button
            testID="market-group-join"
            variant="primary"
            loading={entry.joining}
            onPress={join}
          >
            {session === null ? t`Log in to join` : t`Join group`}
          </Button>
        </View>
      )}
    </Screen>
  );
}
