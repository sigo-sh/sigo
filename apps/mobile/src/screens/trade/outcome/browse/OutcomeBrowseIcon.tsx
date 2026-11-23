// Outcome 浏览卡 / Hero / 即将到期卡的图标（SIGLA-2166，照稿 `mobile-trade-outcome`）。
//
// 数据层只给三种身份（`OutcomeIconIdentity`：crypto / category / hash），壳只做映射：
// - recurring 与 crypto 图标 → `Coin`（走 perp 资产 logo，同市场列表行）；
// - category（economics / sports）→ 44 圆角方块 + 分类图标 / 二级分类首字母（稿里是 `EPL` 这类联赛缩写）；
// - hash 兜底 → 中性方块，不按哈希编造品牌色（稿的兜底由设计补，见设计规格 §4「图标方案需设计补」）。
import { Text, View } from "react-native";

import type { OutcomeCard } from "@sigla/outcome";

import { currentPerpAssetLogoIdentity } from "../../../../platform/asset-branding/identity";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Coin, Icon } from "../../../../ui";
import { outcomeSubCategoryGlyph } from "./outcomeBrowseFormat";

export function OutcomeBrowseIcon({
  card,
  size = 44,
}: {
  readonly card: OutcomeCard;
  /** 稿：卡片 44、即将到期卡 24。 */
  readonly size?: number;
}) {
  const colors = useThemeColors();
  const symbol =
    card.recurring?.underlying ?? (card.icon?.kind === "crypto" ? card.icon.symbol : undefined);
  if (symbol !== undefined) {
    return <Coin sym={symbol} size={size} identity={currentPerpAssetLogoIdentity(symbol)} />;
  }

  const glyph =
    card.icon?.kind === "category" ? outcomeSubCategoryGlyph(card.icon.subCategory) : undefined;
  return (
    <View
      testID="outcome-browse-icon"
      style={{ width: size, height: size }}
      className="shrink-0 items-center justify-center rounded-card bg-fill-2"
    >
      {glyph === undefined ? (
        <Icon
          accessible={false}
          name="stats-chart-outline"
          size={size / 2}
          color={colors.foreground}
        />
      ) : (
        <Text className="text-label font-bold text-muted-foreground">{glyph}</Text>
      )}
    </View>
  );
}
