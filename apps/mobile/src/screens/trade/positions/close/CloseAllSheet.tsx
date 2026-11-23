// 全部平仓 sheet body —— 纯 presentational，由 PositionCloseAllSheet 容器在持仓面板的原生 sheet 内渲染（ADR-0233）。
// 单步确认：列全部持仓（币｜方向杠杆｜规模）+ 价格冲击提示 → 一点批量单签提交。
//
// 高度模型 = fitToContents（sheet 随内容收放、贴底，原生 `auto` 档）：容器不能 flex-1，
// 否则与自动高度打架。持仓多时列表 ScrollView 按窗口高封顶（≤~50% 屏）内滚，标题/警示/按钮钉住不滚
// ——对齐设计稿 Sheet「maxHeight + 内滚」。
//
// 无派生计算（size 展示用 formatSizeForDisplay，sub-lot→"0" 不抛）；真提交在 PositionCloseAllSheet 容器内走
// useMobileOrderSubmit.submitCloseAll（跨币批量单签 reduceOnly FrontendMarket，对齐 HL 官方 Close All）。
//
// 交易设置「Hold to close all positions」开启时（SIGLA-1027）确认键换成长按键：按满
// HOLD_TO_CLOSE_ALL_MS 才走同一个 onConfirm——只改触发方式，不改单据。
import { ScrollView, Text, useWindowDimensions, View } from "react-native";
import { Trans } from "@lingui/react/macro";

import type { CloseAllItem } from "@sigla/perps";
import { useHoldToConfirm } from "@sigla/trade-settings";

import { currentPerpAssetLogoIdentity } from "../../../../platform/asset-branding/identity";
import { Button, Callout, Coin, HoldButton, Stat, Tag } from "../../../../ui";

export function CloseAllSheet({
  items,
  isSubmitting,
  locked = false,
  holdToConfirm,
  onConfirm,
}: {
  items: ReadonlyArray<CloseAllItem>;
  isSubmitting: boolean;
  /** 上一次提交结果不明（受理的腿可能已成交）：锁确认键，核实提示由结果行给出。 */
  locked?: boolean;
  /** 交易设置 Hold to close all positions：开 = 确认键需长按满时长。 */
  holdToConfirm: boolean;
  onConfirm: () => void;
}) {
  // 列表封顶：超过约半屏就内滚，保证标题/警示/按钮始终可见（fitToContents 下 sheet 才不被撑满）。
  const { height } = useWindowDimensions();
  const listMaxHeight = Math.round(height * 0.5);

  return (
    <View>
      <Text className="mb-3.5 text-body font-semibold text-muted-foreground">
        <Trans>Close all {items.length} positions at market?</Trans>
      </Text>

      <ScrollView
        style={{ maxHeight: listMaxHeight }}
        className="mb-3.5"
        showsVerticalScrollIndicator={false}
      >
        <View className="gap-2">
          {items.map(({ position, market }) => (
            <View
              key={position.coin}
              className="flex-row items-center gap-[10px] rounded-card bg-fill-2 p-[14px]"
            >
              <Coin
                sym={position.coin}
                size={30}
                identity={currentPerpAssetLogoIdentity(position.coin)}
              />
              <View className="flex-row items-center gap-[6px]">
                <Text className="text-body font-bold text-foreground">{market.displayName}</Text>
                <Tag tone={position.isLong ? "up" : "down"}>
                  {position.isLong ? <Trans>Long</Trans> : <Trans>Short</Trans>}
                </Tag>
                <Tag>{`${position.leverage}×`}</Tag>
              </View>
              <Stat
                align="end"
                className="ml-auto"
                label={<Trans>Size</Trans>}
                value={`${market.formatSizeFormatted(position.absSize)} ${position.coin}`}
              />
            </View>
          ))}
        </View>
      </ScrollView>

      <Callout tone="short" icon className="mb-4">
        <Trans>Market closes may cause price impact. Review the positions before continuing.</Trans>
      </Callout>

      {holdToConfirm ? (
        <HoldCloseAllButton isSubmitting={isSubmitting} locked={locked} onConfirm={onConfirm} />
      ) : (
        <Button
          loading={isSubmitting}
          disabled={locked}
          testID="close-all-submit"
          variant="sell"
          size="large"
          full
          onPress={onConfirm}
        >
          <Trans>Close all</Trans>
        </Button>
      )}
    </View>
  );
}

/** 长按版确认键：文案对齐官方 Market 档 `Hold to Market Close`（mobile 只有市价一档）。 */
function HoldCloseAllButton({
  isSubmitting,
  locked,
  onConfirm,
}: {
  isSubmitting: boolean;
  locked: boolean;
  onConfirm: () => void;
}) {
  const hold = useHoldToConfirm({ onConfirm, disabled: isSubmitting || locked });
  return (
    <HoldButton
      loading={isSubmitting}
      disabled={locked}
      testID="close-all-submit"
      variant="sell"
      size="large"
      full
      progress={hold.progress}
      onHoldStart={hold.start}
      onHoldEnd={hold.cancel}
    >
      <Trans>Hold to Market Close</Trans>
    </HoldButton>
  );
}
