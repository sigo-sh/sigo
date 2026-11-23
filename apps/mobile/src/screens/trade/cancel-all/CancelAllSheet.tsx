// 全部撤单 sheet body —— 纯 presentational，由 OrdersCancelAllSheet 容器在持有者的原生 sheet 内渲染（ADR-0233）。
// 单步确认：列全部挂单（币｜方向类型｜价格·数量）→ 一点批量单签撤掉。对齐 Close All 的形制。
//
// 高度模型 = fitToContents（随挂单数收放，原生 `auto` 档）：列表超约半屏内滚，
// 标题/按钮钉住不滚。无派生计算——行文案由 `cancelAllRowsFromOpenOrders` 投影好再传进来。
import { ScrollView, Text, useWindowDimensions, View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { currentPerpAssetLogoIdentity } from "../../../platform/asset-branding/identity";
import { Button, Coin, Tag } from "../../../ui";
import type { CancelAllRow } from "./cancelAllRows";

export function CancelAllSheet({
  rows,
  isSubmitting,
  onConfirm,
}: {
  rows: ReadonlyArray<CancelAllRow>;
  isSubmitting: boolean;
  onConfirm: () => void;
}) {
  const { height } = useWindowDimensions();
  const listMaxHeight = Math.round(height * 0.5);

  return (
    <View>
      <Text className="mb-3.5 text-body font-semibold text-muted-foreground">
        <Trans>Cancel all {rows.length} open orders?</Trans>
      </Text>

      <ScrollView
        style={{ maxHeight: listMaxHeight }}
        className="mb-3.5"
        showsVerticalScrollIndicator={false}
      >
        <View className="gap-2">
          {rows.map((row) => (
            <View
              key={row.key}
              className="flex-row items-center gap-2.5 rounded-card bg-fill-2 px-3.5 py-2.5"
            >
              {row.coin === null ? null : (
                <Coin sym={row.coin} size={30} identity={currentPerpAssetLogoIdentity(row.coin)} />
              )}
              {/* 中列吃剩余宽（min-w-0 才允许收缩）：订单类型 tag 可能很长（Take Profit Market），
                  不给收缩会把右列的价格/数量挤出卡片。 */}
              <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                <Text numberOfLines={1} className="shrink-0 text-body font-bold text-foreground">
                  {row.title}
                </Text>
                <Tag tone={row.isBuy ? "up" : "down"}>
                  {row.isBuy ? <Trans>Buy</Trans> : <Trans>Sell</Trans>}
                </Tag>
                <Text numberOfLines={1} className="font-normal shrink text-caption text-text-3">
                  {row.orderType}
                </Text>
              </View>
              <View className="shrink-0 items-end pl-2">
                <Text className="text-caption text-text-3" testID={`cancel-all-price-${row.oid}`}>
                  {row.price}
                </Text>
                <Text className="text-body font-bold tabular-nums text-foreground">{row.size}</Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      <Button
        loading={isSubmitting}
        testID="orders-cancel-all-confirm"
        variant="sell"
        size="large"
        full
        onPress={onConfirm}
      >
        <Trans>Cancel all</Trans>
      </Button>
    </View>
  );
}
