// 观察点库（SIG-213，spec §14.9）——overlay `/strategy-observations`，策略列表的 Observations 行进入。所有者级、只放自定义观察点，
// 名下各条策略都能取用。行 = 名字（有策略能更新到新版的带 warning「Update」）+ 白话一行 + 被几条策略用，整行进详情。新建只经 AI：
// 右上 + 回 Bot 首页。本屏唯一 ⓘ 讲库与「版本钉副本」。稿 `mobile-observations` 只当参考（ADR-0359）。
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useCustomObservations, type CustomObservationListItem } from "@sigla/strategy";
import { observationHasUpdate, observationStrategyCount } from "@sigla/strategy/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Card,
  EmptyState,
  Header,
  Icon,
  LoadingPanel,
  Screen,
  StatePanel,
  Tag,
  useSheetWith,
} from "../../../ui";
import { useBotOwnerSession } from "../../bot/useBotOwnerSession";
import {
  InfoButton,
  SectionHeader,
  StrategyInfoSheet,
  type StrategyInfoTopic,
} from "../StrategyInfo";
import { UsedByCount } from "./ObservationParts";

export function ObservationsScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const observations = useCustomObservations(session, demand);
  const info = useSheetWith<StrategyInfoTopic>();
  const items = observations.data;

  const newWithAi = () => router.navigate("/bot");
  return (
    <Screen surface="grouped" underHeader testID="observations-screen">
      <Header
        title={t`Observations`}
        border={false}
        right={
          session ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`New observation with AI`}
              onPress={newWithAi}
              className="h-9 w-9 items-center justify-center"
              testID="observations-new-with-ai"
            >
              <Icon name="add" size={22} color={colors.foreground} />
            </Pressable>
          ) : undefined
        }
      />
      {session === undefined ||
      (session !== null && items === undefined && !observations.isError) ? (
        <LoadingPanel />
      ) : session === null ? (
        <EmptyScroll>
          <EmptyState
            testID="observations-guest"
            icon="eye-outline"
            title={t`Your observations`}
            text={t`Log in to see your observations.`}
          />
        </EmptyScroll>
      ) : items === undefined ? (
        <StatePanel
          testID="observations-error"
          fill
          tone="short"
          message={t`Couldn’t load your observations. Check your connection and try again.`}
          onRetry={() => void observations.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyScroll>
          <EmptyState
            testID="observations-empty"
            icon="eye-outline"
            title={t`No custom observations yet`}
            text={t`Describe a signal you watch and AI turns it into one.`}
            action={{ label: t`New with AI`, onPress: newWithAi }}
          />
        </EmptyScroll>
      ) : (
        <ScrollView
          testID="observations-scroll"
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          contentContainerClassName="px-gutter pb-10"
        >
          <SectionHeader
            title={t`Your observations`}
            info={
              <InfoButton
                label={t`About observations`}
                onPress={() =>
                  void info.present({
                    title: t`Your observations`,
                    description: t`Signals AI wrote from your own trading ideas. Any of your strategies can use them. Each strategy version keeps the copy it was saved with; updating to a newer one saves a new version.`,
                  })
                }
              />
            }
            trailing={<Text className="text-label text-text-3">{items.length}</Text>}
          />
          <Card pad="none" className="overflow-hidden">
            {items.map((item, index) => (
              <ObservationRow
                key={item.id}
                item={item}
                divider={index < items.length - 1}
                onPress={() =>
                  router.push({ pathname: "/strategy-observation", params: { id: item.id } })
                }
              />
            ))}
          </Card>
        </ScrollView>
      )}
      <StrategyInfoSheet sheet={info} />
    </Screen>
  );
}

/** 空态 / 未登录：放进自动让开头部的滚动区（屏是 underHeader，直接挂会被导航栏盖住，同策略列表的空态）。 */
function EmptyScroll({ children }: { readonly children: ReactNode }) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      contentContainerClassName="px-gutter pt-[48px] pb-10"
    >
      {children}
    </ScrollView>
  );
}

function ObservationRow({
  item,
  divider,
  onPress,
}: {
  readonly item: CustomObservationListItem;
  readonly divider: boolean;
  readonly onPress: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const update = observationHasUpdate(item);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className={`flex-row items-center gap-[10px] px-[14px] py-[11px] ${divider ? "border-b border-hair" : ""}`}
      testID={`observation-row-${item.id}`}
    >
      <View className="min-w-0 flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[6px]">
          <Text numberOfLines={1} className="shrink text-body font-semibold text-foreground">
            {item.name}
          </Text>
          {update ? <Tag tone="warning">{t`Update`}</Tag> : null}
        </View>
        <Text numberOfLines={1} className="text-label text-muted-foreground">
          {item.description}
        </Text>
        <UsedByCount count={observationStrategyCount(item)} />
      </View>
      <Icon name="chevron-forward" size={14} color={colors.text3} />
    </Pressable>
  );
}
