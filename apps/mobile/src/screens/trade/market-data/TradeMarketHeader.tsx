// 交易页市场头（perps / spot 共用一份）—— 按设计稿
// https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/screen-trade.jsx「market header」逐字还原：
// `{pair} {Tag} ⌄` + 第二行 24h 涨跌 → 右侧两颗 IconButton（看图 / more）。
// 稿里画在头部之上的市场类型 tabs 归 `TradeScreen`——它是屏级 chrome，跟着 kind 重挂会闪。
//
// 与旧版的差异全部来自设计稿：无币 logo、无分隔线、**最新价不在头部**（迁到订单簿中缝，
// 见 OrderBookPanel——那里印的是**最新成交价**，不是 mid，故头部去掉价格后用户仍读得到 Last）。
// 稿里 more 那颗 `dotsBold` 拉的就是交易设置面：screen-trade.jsx:1553 的 sheet 标题即
// `Trade settings`（下单模式 / 确认项 / 最大滑点），稿中不存在第二种「更多」面板。故现行为
// 与稿一致，不是待办（SIGLA-585 查证）。
//
// presentational：不订阅行情、不读 store，数据与回调由 perps / spot 两个容器注入。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { FeedFreshness } from "@sigla/shared-kernel";

import type { FormattedDailyChange } from "../../../platform/format/dailyChange";
import { FreshnessMark } from "../../../platform/realtime/FreshnessMark";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, IconButton, Tag, toneClass, TradeIcon, type TagTone } from "../../../ui";

/** 稿里头部动作图标是 36 见方、tone strong、零间距，向右上各溢出 8px 贴边。 */
const ACTION_ICON_SIZE = 36;

/**
 * 稿 screen-trade.jsx:586-588 的类型徽标三档：`Perps` / `Spot` / `HIP-3`。
 * 文案与色调恒定同进同出（只有 HIP-3 走 accent），故合成一件由容器算好注入。
 */
export interface TradeMarketTypeTag {
  readonly label: string;
  readonly tone: TagTone;
}

export function TradeMarketHeader({
  displayName,
  marketType,
  deploymentBadge,
  change,
  freshness = "fresh",
  pickerAccessibilityLabel,
  pickerTestID,
  onPicker,
  onChart,
  onSettings,
  onShare,
}: {
  readonly displayName: string;
  readonly marketType: TradeMarketTypeTag;
  readonly deploymentBadge?: ReactNode;
  readonly change: FormattedDailyChange;
  /** 24h 涨跌所在 channel 的新鲜度（ADR-0324）；缺省 `fresh`。 */
  readonly freshness?: FeedFreshness;
  readonly pickerAccessibilityLabel: string;
  readonly pickerTestID: string;
  readonly onPicker: () => void;
  /**
   * 看图入口。**必传**：稿不分市场类型，两面都有这颗键；SIGLA-597 落地现货 chart 屏后
   * `SpotTradeSurface` 也已接上，可选性没有消费方了（SIGLA-585 收口）。
   */
  readonly onChart: () => void;
  readonly onSettings: () => void;
  /** 分享这个市场到私信（SIGLA-2145）；缺省 = 不提供（spot 等未接的入口）。 */
  readonly onShare?: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();

  return (
    <View className="flex-row items-start justify-between px-gutter pb-1">
      <Pressable
        testID={pickerTestID}
        accessibilityRole="button"
        accessibilityLabel={pickerAccessibilityLabel}
        onPress={onPicker}
        className="-ml-1 min-w-0 flex-1 rounded-md p-1"
      >
        <View className="flex-row items-center gap-1.5">
          <Text
            testID="trade-active-market"
            numberOfLines={1}
            className="shrink text-title font-extrabold tracking-[-0.02em] text-foreground"
          >
            {displayName}
          </Text>
          {/* 三档由 perps / spot 两个容器算好注入（SIGLA-690）；
                市场类型 tabs 仍只有两档，见 TradeMarketTypeTabs。 */}
          {deploymentBadge}
          <Tag tone={marketType.tone}>{marketType.label}</Tag>
          <Icon name="chevron-down" size={16} color={colors.mutedForeground} />
        </View>
        <View className="flex-row items-center gap-2">
          <FreshnessMark freshness={freshness}>
            <Text
              testID="market-24h-change"
              className={`text-caption font-semibold ${toneClass(freshness === "fresh" ? change.tone : undefined)}`}
            >
              {change.text}
            </Text>
          </FreshnessMark>
        </View>
      </Pressable>
      <View className="-mr-2 -mt-2 flex-row items-center">
        {onShare !== undefined && (
          <IconButton
            name="share-outline"
            size={ACTION_ICON_SIZE}
            tone="strong"
            testID="market-share-dm"
            accessibilityLabel={t`Share market`}
            onPress={onShare}
          />
        )}
        <IconButton
          // 稿里看图键是 candles 字形，Ionicons 无对标款；复用 NavIcons 里那份自绘件
          // （与底部 Trade tab 同一条 path，即 mockup icons.jsx 的 `candles`）。
          renderIcon={(color) => <TradeIcon color={color} size={20} />}
          size={ACTION_ICON_SIZE}
          tone="strong"
          accessibilityLabel={t`Chart`}
          onPress={onChart}
        />
        <IconButton
          name="ellipsis-horizontal"
          size={ACTION_ICON_SIZE}
          tone="strong"
          testID="trade-settings-trigger"
          accessibilityLabel={t`Trade settings`}
          onPress={onSettings}
        />
      </View>
    </View>
  );
}
