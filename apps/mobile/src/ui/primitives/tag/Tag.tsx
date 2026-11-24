// 着色徽标：通用状态色（success / warning / info / destructive / accent / neutral）。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

export type TagTone = "neutral" | "accent" | "success" | "warning" | "info" | "destructive";

const TONE_BG: Record<TagTone, string> = {
  neutral: "bg-fill-2",
  accent: "bg-primary-dim",
  success: "bg-success/10",
  warning: "bg-warning/10",
  info: "bg-info/10",
  destructive: "bg-destructive/10",
};
const TONE_TEXT: Record<TagTone, string> = {
  neutral: "text-muted-foreground",
  accent: "text-primary",
  success: "text-success",
  warning: "text-warning",
  info: "text-info",
  destructive: "text-destructive",
};

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: TagTone }) {
  return (
    <View className={`self-start rounded-xs px-1.5 py-0.5 ${TONE_BG[tone]}`}>
      <Text className={`text-caption leading-[14px] font-medium ${TONE_TEXT[tone]}`}>
        {children}
      </Text>
    </View>
  );
}
