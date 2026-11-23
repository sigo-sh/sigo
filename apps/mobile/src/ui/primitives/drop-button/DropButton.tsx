// 自建原语 · 下拉触发钮 —— 对照 explore-vaults.jsx `MvDropBtn`：32 高、fill-2 底、文案截断 + ⌄。
// Vaults 筛选 / 区间、Staking 排序 / APR 区间 / 历史排序共用，收敛此前各屏手搓的两份实现。
// 不给 `onPress` = 纯视觉（作 `Menu` 的触发件：点按归 Menu，里层不能再有 Pressable，SIGLA-1684）。
import { Pressable, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { verticalHitSlop } from "../../foundation/hitTarget";
import { capsuleShape } from "../../foundation/radius";
import { Icon } from "../icon/Icon";

type DropButtonProps = {
  readonly label: string;
  /** 在 flex 行里允许收缩（长文案截断），默认不收缩。 */
  readonly grow?: boolean;
} & (
  | {
      readonly onPress: () => void;
      readonly testID: string;
      readonly accessibilityLabel: string;
    }
  /** 纯视觉触发件（套在 `Menu` 里，testID / 读屏名归 Menu）。 */
  | {
      readonly onPress?: undefined;
      readonly testID?: undefined;
      readonly accessibilityLabel?: undefined;
    }
);

// 32 高胶囊；< 44 的命中区上下补足（ADR-0203 决策 5）
const DROP_HEIGHT = 32;
const DROP_SHAPE = capsuleShape(DROP_HEIGHT);
const DROP_HIT_SLOP = verticalHitSlop(DROP_HEIGHT);

export function DropButton({ label, onPress, testID, accessibilityLabel, grow }: DropButtonProps) {
  const colors = useThemeColors();
  const className = `min-w-0 flex-row items-center gap-1.5 bg-fill-2 pl-3 pr-2.5 ${grow === true ? "shrink" : ""}`;
  const content = (
    <>
      <Text numberOfLines={1} className="shrink text-body font-semibold text-foreground">
        {label}
      </Text>
      <Icon name="chevron-down" size={14} color={colors.text3} />
    </>
  );
  if (onPress === undefined)
    return (
      <View style={DROP_SHAPE} className={className}>
        {content}
      </View>
    );
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={DROP_HIT_SLOP}
      style={DROP_SHAPE}
      className={className}
    >
      {content}
    </Pressable>
  );
}
