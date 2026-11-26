// 着色徽标：通用状态色（success / warning / destructive / accent / neutral）。
// success / warning 落 status-done / status-attention；Agent 状态走 StatusBadge。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

export type TagTone = "neutral" | "accent" | "success" | "warning" | "destructive";

const TONE_BG: Record<TagTone, string> = {
  neutral: "bg-fill-2",
  accent: "bg-primary-dim",
  success: "bg-status-done/10",
  warning: "bg-status-attention/10",
  destructive: "bg-destructive/10",
};
const TONE_TEXT: Record<TagTone, string> = {
  neutral: "text-muted-foreground",
  accent: "text-primary",
  success: "text-status-done",
  warning: "text-status-attention",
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
