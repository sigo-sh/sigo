import type { ReactNode } from "react";
import { Text } from "react-native";

interface SectionTitleProps {
  readonly children: ReactNode;
}

/** 区块标题：句首大写（不转全大写）、600 字重、上 22 / 下 8 / 左右 4。 */
export function SectionTitle({ children }: SectionTitleProps) {
  return (
    <Text className="mx-1 mb-2 mt-[22px] text-body font-semibold text-fg-subtle">{children}</Text>
  );
}
