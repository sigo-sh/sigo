// 自建原语 · 着色徽标（mobile-ui-kit issue 02）—— 对照 ui.jsx `Tag`：tone neutral/up/down/accent，
// sans 11 medium、圆角 4、行高 14（设计稿 `99a741366` 改版，SIGLA-884）。
// 涨跌幅 / 杠杆 / 状态用。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

export type TagTone = "neutral" | "up" | "down" | "accent" | "warning";

const TONE_BG: Record<TagTone, string> = {
  neutral: "bg-fill-2",
  up: "bg-long-wash",
  down: "bg-short-wash",
  accent: "bg-primary-dim",
  warning: "bg-warning/10",
};
const TONE_TEXT: Record<TagTone, string> = {
  neutral: "text-muted-foreground",
  up: "text-long",
  down: "text-short",
  accent: "text-primary",
  warning: "text-warning",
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
