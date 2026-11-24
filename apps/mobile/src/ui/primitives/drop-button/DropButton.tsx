// 下拉触发钮 —— 32 高、fill-2 底、文案截断 + ⌄。
// 不给 `onPress` = 纯视觉（作菜单的触发件：点按归菜单，里层不能再有 Pressable）。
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
  /** 纯视觉触发件（套在菜单里，testID / 读屏名归菜单）。 */
  | {
      readonly onPress?: undefined;
      readonly testID?: undefined;
      readonly accessibilityLabel?: undefined;
    }
);

// 32 高胶囊；< 44 的命中区上下补足。
const DROP_HEIGHT = 32;
const DROP_SHAPE = capsuleShape(DROP_HEIGHT);
const DROP_HIT_SLOP = verticalHitSlop(DROP_HEIGHT);

export function DropButton({
  label,
  onPress,
  testID,
  accessibilityLabel,
  grow,
}: DropButtonProps) {
  const colors = useThemeColors();
  const className = `min-w-0 flex-row items-center gap-1.5 bg-fill-2 pl-3 pr-2.5 ${grow === true ? "shrink" : ""}`;
  const content = (
    <>
      <Text
        numberOfLines={1}
        className="shrink text-body font-semibold text-foreground"
      >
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
