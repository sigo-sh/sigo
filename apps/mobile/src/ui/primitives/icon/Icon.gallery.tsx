import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { ICON_SF_SYMBOLS, type IconName } from "../../foundation/iconName";
import { defineStory } from "../../gallery-kit/story";
import { Icon } from "./Icon";

const NAMES = Object.keys(ICON_SF_SYMBOLS) as IconName[];

/** 映射表全量：iOS 上看到的是 SF Symbol，Android 上是 Ionicons——两端对照就靠这一屏。 */
function AllIcons() {
  const colors = useThemeColors();
  return (
    <View className="flex-row flex-wrap gap-y-3">
      {NAMES.map((name) => (
        <View key={name} className="w-1/4 items-center gap-1">
          <Icon name={name} size={20} color={colors.foreground} />
          <Text numberOfLines={1} className="text-caption text-muted-foreground">
            {name}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Sizes() {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-end gap-4">
      {[11, 13, 16, 20, 24].map((size) => (
        <Icon key={size} name="star" size={size} color={colors.info} />
      ))}
    </View>
  );
}

export const story = defineStory({
  components: ["Icon"],
  summary:
    "图标单门：iOS 画 SF Symbols、Android 画 Ionicons，字形名只收 IconName（映射表的键）。尺寸与颜色由调用点给，纯装饰图标传 accessible={false}。表里没有的图标先在 ui/foundation/iconName.ts 补一行（值须在 SF Symbols 4.2 内）。",
  cases: [
    { label: "映射表全量", Demo: AllIcons },
    { label: "size · 11 / 13 / 16 / 20 / 24", Demo: Sizes },
  ],
});
