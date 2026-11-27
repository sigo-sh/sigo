// 导航栏标题胶囊（Android / iOS < 26 退化）：44 高无底 Pressable，结构与 iOS 玻璃版一致。
import type { ReactNode } from "react";
import { Pressable } from "react-native";

interface HeaderCapsuleButtonProps {
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly testID?: string;
  /** 横排、垂直居中的纯视觉内容；不要在里面再放 Pressable。 */
  readonly children: ReactNode;
}

const CONTENT_CLASS =
  "h-[44px] min-w-0 max-w-full flex-row items-center gap-[8px] rounded-full pl-[6px] pr-[14px]";

export function HeaderCapsuleButton({
  accessibilityLabel,
  onPress,
  testID,
  children,
}: HeaderCapsuleButtonProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      className={`${CONTENT_CLASS} active:bg-fill-regular`}
    >
      {children}
    </Pressable>
  );
}
