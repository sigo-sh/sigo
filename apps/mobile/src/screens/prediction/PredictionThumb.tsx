// 卡片 / 详情头的事件缩略图（照稿 `PredThumb`）——上游 image 可能缺失，退化成中性方托 + 图标，
// 不塞占位图片（缺图是事实，不是错误）。
import { View } from "react-native";
import { Image } from "expo-image";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon } from "../../ui";

export function PredictionThumb({
  imageUrl,
  size = 40,
}: {
  imageUrl: string | null;
  size?: number;
}) {
  const colors = useThemeColors();
  return (
    <View
      className="shrink-0 items-center justify-center overflow-hidden rounded-card bg-fill-2"
      style={{ width: size, height: size }}
    >
      {imageUrl === null ? (
        <Icon name="stats-chart-outline" size={size * 0.45} color={colors.mutedForeground} />
      ) : (
        <Image
          source={{ uri: imageUrl }}
          style={{ width: size, height: size }}
          contentFit="cover"
          // 默认 `'disk'` 不给内存层，而本次迁移的收益恰在内存层（ADR-0123 决策 4）。
          cachePolicy="memory-disk"
        />
      )}
    </View>
  );
}
