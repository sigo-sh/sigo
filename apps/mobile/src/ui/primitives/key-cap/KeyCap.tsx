// 终端按键（IOSTerminal 接管态的按键栏）：key 底色，按下或锁定（如 Ctrl 已按住）用 key-active，等宽字体。
import { Pressable, Text } from "react-native";

import { hitSlopFor } from "../../foundation/hitTarget.ts";

const KEY_HEIGHT = 36;

interface KeyCapProps {
  /** 键面字形（esc、⇥、^C …）。 */
  label: string;
  /** 读屏名；字形本身读不清时必填（如「Tab」「Control」）。 */
  accessibilityLabel?: string;
  /** 锁定态：修饰键已按住。 */
  active?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  /** 按住重复：按下即开始，松开停止。 */
  onPressIn?: () => void;
  onPressOut?: () => void;
  testID?: string;
}

export function KeyCap({
  label,
  accessibilityLabel,
  active = false,
  disabled = false,
  onPress,
  onPressIn,
  onPressOut,
  testID,
}: KeyCapProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      hitSlop={hitSlopFor(KEY_HEIGHT)}
      className={`h-[36px] min-w-[36px] items-center justify-center rounded-md px-[6px] ${
        active ? "bg-fill-key-active" : "bg-fill-key active:bg-fill-key-active"
      } ${disabled ? "opacity-40" : ""}`}
    >
      <Text className="font-mono text-keycap text-fg">{label}</Text>
    </Pressable>
  );
}
