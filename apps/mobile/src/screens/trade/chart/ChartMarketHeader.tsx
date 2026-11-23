// 行情详情屏头部（perps / spot 共用一份，SIGLA-597）—— 对照 mockup screen-chart.jsx 顶部。
// 币种块（Coin + 显示名 + 市场类型 Tag + chevron，点拉 picker）与 star 收藏进原生导航栏（SIGLA-1697 /
// ADR-0203 决策 3）：币种块是 titleView、star 在右槽、返回归系统返回键与右滑。
// 币种块与对话头同一套导航控件（`BotChatTitle`）：`HeaderCapsuleButton`（44pt 胶囊，iOS 26+ 可交互 Liquid Glass），字用 title + bold。
// sheet 呈现（SIGLA-2082）同一组件换成 `SheetHeader`：左 ✕ 取消、币种块居中、star 在右；顶栏在原生 header 槽里，
// 下拉它关闭 sheet（标题区才是 sheet 的拖拽区，见 `ChartPresentation`）。
// 屏体只留价格块，照稿四行：`Last price` 标签 + 大字最新价 + `$价 + 24h 涨跌幅` + Mark；
// 右侧 24h 统计四格由容器注入（perps / spot 的可用字段不同，稿的格数一致）。
//
// presentational：不订阅行情、不读 store，数据与回调由 perps / spot 两个容器注入。
import type { ComponentProps, ReactNode } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { FeedFreshness } from "@sigla/shared-kernel";

import type { PriceTone } from "../../../platform/format/dailyChange";
import { priceDirectionTone, trendTone } from "../../../platform/format/signedTone";
import { FreshnessMark } from "../../../platform/realtime/FreshnessMark";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Header,
  HeaderCapsuleButton,
  Icon,
  Row,
  SheetHeader,
  SignedText,
  Tag,
  toneClass,
} from "../../../ui";
import { useChartSheetCloseAction, type ChartPresentation } from "./ChartPresentation";

export interface ChartHeaderStat {
  readonly id: string;
  readonly label: ReactNode;
  readonly value: string;
}

export interface ChartHeaderPrice {
  /** 已格式化的最新成交价；无成交时为 `—`。 */
  readonly lastText: string;
  readonly hasLastPrice: boolean;
  /** 24h 涨跌幅文案（含符号与 `%`）；无数据为 `—`。 */
  readonly changeText: string;
  /** 大字价格与涨跌幅的染色方向（涨绿跌红，无数据白）；配色表归本件，容器不碰 class。 */
  readonly tone: PriceTone;
  /** 已格式化的 Mark 价；无数据为 `—`。 */
  readonly markText: string;
  /** Mark / 24h 涨跌所在 channel 的新鲜度（ADR-0324）；缺省 `fresh`。 */
  readonly freshness?: FeedFreshness;
}

export function ChartMarketHeader({
  presentation,
  displayName,
  marketTypeLabel,
  logo,
  isFavorite,
  onToggleFavorite,
  onPicker,
  price,
  stats,
}: {
  readonly presentation: ChartPresentation;
  readonly displayName: string;
  readonly marketTypeLabel: string;
  readonly logo: ReactNode;
  readonly isFavorite: boolean;
  readonly onToggleFavorite: () => void;
  readonly onPicker: () => void;
  readonly price: ChartHeaderPrice;
  readonly stats: ReadonlyArray<ChartHeaderStat>;
}) {
  const { t } = useLingui();
  // 稿的口径：涨绿跌红（大字价格持平走主文字色，涨跌幅持平走 neutral）。
  const freshness = price.freshness ?? "fresh";
  const priceClass = toneClass(priceDirectionTone(price.tone));

  return (
    <View className="bg-background px-gutter pb-2.5">
      <ChartNavBar
        onClose={presentation.kind === "sheet" ? presentation.onClose : undefined}
        displayName={displayName}
        marketTypeLabel={marketTypeLabel}
        logo={logo}
        isFavorite={isFavorite}
        onToggleFavorite={onToggleFavorite}
        onPicker={onPicker}
      />
      {/* 价格块 + 24h 统计 */}
      <View className="mt-1 flex-row items-start justify-between gap-4">
        <View>
          {/* 照稿四行：标签 / 大字最新价 / `$价 + 24h 涨跌幅` / Mark */}
          <Text className="text-caption font-medium text-text-3">{t`Last price`}</Text>
          <Text className={`mt-0.5 text-display-sm font-bold tabular-nums ${priceClass}`}>
            {price.lastText}
          </Text>
          <View className="mt-1 flex-row items-baseline gap-2">
            <Text className="font-mono text-label tabular-nums text-foreground">
              {price.hasLastPrice ? `$${price.lastText}` : "—"}
            </Text>
            <FreshnessMark freshness={freshness}>
              <SignedText
                size="sm"
                weight="semibold"
                tone={freshness === "fresh" ? trendTone(price.tone) : "neutral"}
                text={price.changeText}
              />
            </FreshnessMark>
          </View>
          <FreshnessMark freshness={freshness} className="mt-1">
            <Text className="text-label font-normal text-muted-foreground">
              {t`Mark`}{" "}
              <Text className="font-mono tabular-nums text-foreground">{price.markText}</Text>
            </Text>
          </FreshnessMark>
        </View>
        <View className="w-[170px] gap-[2px]">
          {stats.map((s) => (
            <Row key={s.id} size="xs" label={s.label} value={s.value} />
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * 导航栏配置：只收不随行情变的 props，价格 tick 重渲屏体时本件被 React Compiler 跳过，
 * 原生栏不会每 tick 重配一次。
 */
function ChartNavBar({
  onClose,
  displayName,
  marketTypeLabel,
  logo,
  isFavorite,
  onToggleFavorite,
  onPicker,
}: {
  /** 给了 = sheet 呈现：顶栏走 `SheetHeader`，左 ✕ 取消。 */
  readonly onClose: (() => void) | undefined;
  readonly displayName: string;
  readonly marketTypeLabel: string;
  readonly logo: ReactNode;
  readonly isFavorite: boolean;
  readonly onToggleFavorite: () => void;
  readonly onPicker: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const favoriteLabel = isFavorite ? t`Remove from favorites` : t`Add to favorites`;
  const titleView = (
    <HeaderCapsuleButton
      testID="market-picker-trigger"
      accessibilityLabel={displayName}
      onPress={onPicker}
    >
      {logo}
      <Text
        testID="chart-active-market"
        numberOfLines={1}
        className="shrink text-title font-bold text-foreground"
      >
        {displayName}
      </Text>
      {/* Tag 自带 self-start，直接放进行会被顶到胶囊上沿；包一层才跟着 items-center 居中。 */}
      <View>
        <Tag tone="neutral">{marketTypeLabel}</Tag>
      </View>
      <Icon name="chevron-down" size={15} color={colors.mutedForeground} />
    </HeaderCapsuleButton>
  );
  if (onClose !== undefined)
    return (
      <ChartSheetNavBar
        displayName={displayName}
        titleView={titleView}
        onClose={onClose}
        favorite={{
          icon: isFavorite ? "star" : "star-outline",
          label: favoriteLabel,
          onPress: onToggleFavorite,
          testID: "chart-favorite-toggle",
        }}
      />
    );
  return (
    <Header
      title={displayName}
      border={false}
      titleView={titleView}
      rightIcons={[
        {
          name: isFavorite ? "star" : "star-outline",
          accessibilityLabel: favoriteLabel,
          onPress: onToggleFavorite,
        },
      ]}
    />
  );
}

/** sheet 呈现的顶栏：左 ✕ 取消、币种块居中、收藏星在右。 */
function ChartSheetNavBar({
  displayName,
  titleView,
  onClose,
  favorite,
}: {
  readonly displayName: string;
  readonly titleView: ReactNode;
  readonly onClose: () => void;
  readonly favorite: ComponentProps<typeof SheetHeader>["rightIcon"];
}) {
  return (
    <SheetHeader
      title={displayName}
      titleView={titleView}
      cancel={useChartSheetCloseAction(onClose)}
      rightIcon={favorite}
    />
  );
}
