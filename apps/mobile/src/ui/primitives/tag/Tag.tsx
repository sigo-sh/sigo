// 着色徽标：通用状态色（success / warning / info / destructive / accent / neutral），working 只用于 Agent 进行中。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

export type TagTone =
  | "neutral"
  | "accent"
  | "success"
  | "warning"
  | "info"
  | "working"
  | "destructive";

const TONE_BG: Record<TagTone, string> = {
  neutral: "bg-fill-2",
  accent: "bg-primary-dim",
  success: "bg-success/10",
  warning: "bg-warning/10",
  info: "bg-info/10",
  working: "bg-working/10",
  destructive: "bg-destructive/10",
};
const TONE_TEXT: Record<TagTone, string> = {
  neutral: "text-muted-foreground",
  accent: "text-primary",
  success: "text-success",
  warning: "text-warning",
  info: "text-info",
  working: "text-working",
  destructive: "text-destructive",
};

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: TagTone }) {
  return (
    <View className={`self-start rounded-xs px-1.5 py-0.5 ${TONE_BG[tone]}`}>
      <Text className={`text-caption font-medium leading-[14px] ${TONE_TEXT[tone]}`}>
        {children}
      </Text>
    </View>
  );
}
