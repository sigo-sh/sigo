// 通用占位屏体（issue 01/05 stub）—— 居中图标 + 标题 + 可选说明。
// 各「未上线 / 后续 slice 填充」的 tab 与 overlay 共用，避免每屏各拼一套居中空态。
import { View } from "react-native";

import { IconHero, type IconName } from "../ui";

interface PlaceholderProps {
  icon: IconName;
  title: string;
  note?: string;
}

export function Placeholder({ icon, title, note }: PlaceholderProps) {
  return (
    <View className="flex-1 justify-center px-8">
      <IconHero icon={icon} tone="neutral" title={title}>
        {note || undefined}
      </IconHero>
    </View>
  );
}
