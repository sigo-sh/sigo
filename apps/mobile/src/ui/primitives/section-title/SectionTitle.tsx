import type { ReactNode } from "react";
import { Text } from "react-native";

interface SectionTitleProps {
  children: ReactNode;
}

// 照稿 `screen-preferences.jsx:3`：句首大写（不转全大写）、600 字重、上 22 / 下 8 / 左右 4。
export function SectionTitle({ children }: SectionTitleProps) {
  return (
    <Text className="mx-1 mb-2 mt-[22px] text-body font-semibold text-text-3">{children}</Text>
  );
}
