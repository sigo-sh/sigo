// iOS 请求卡片（RequestCard 画板 platform=ios，决策 0031、0034）：终端 blocked 时固定在对话输入框上方，
// 琥珀底和细描边只表示等你处理。按键与选项都是 44 命中区，任何模式都不推断、不高亮选项。
import { Pressable, Text, View } from "react-native";

import { waitedLabel } from "./waitedLabel.ts";

/** core 给出的一条请求选项：`key` 是要送进终端的按键（`1`、`2`…），`text` 是选项原文。 */
export interface RequestOption {
  readonly key: string;
  readonly text: string;
}

/** 按键模式的一排键：`key` 交给 `onKey`，`glyph` 是键面，`label` 是读屏名。 */
const REQUEST_KEYS = [
  { key: "1", glyph: "1", label: "Send key 1" },
  { key: "2", glyph: "2", label: "Send key 2" },
  { key: "3", glyph: "3", label: "Send key 3" },
  { key: "enter", glyph: "⏎", label: "Send Enter" },
  { key: "escape", glyph: "esc", label: "Send Esc" },
] as const;

export interface RequestCardProps {
  /** 开始等你的时刻（毫秒时间戳）；「等你回复 · N 分钟」在组件里按 `now` 算。 */
  readonly waitedSince: number | null;
  /** 当前时刻，由调用方的时钟给出，组件保持纯渲染。 */
  readonly now: number;
  /** 问题文本（`status.msg`）。 */
  readonly question: string;
  /** 除这一个以外还在等你的终端数；0 时不画「还有 N 个」。 */
  readonly others: number;
  /** core 给出的选项；传了就是选项模式（整行按钮），不传是按键模式（`1`–`3`、`⏎`、`esc`）。 */
  readonly options?: readonly RequestOption[] | undefined;
  /** 按下一个键或选项：参数是要送进终端的按键名（`1`、`enter`、`escape`，或选项的 `key`）。 */
  readonly onKey: (key: string) => void;
  /** 「在终端处理」：切到终端页。 */
  readonly onTerminal: () => void;
  /** 「还有 N 个」：跳回 Inbox。 */
  readonly onInbox: () => void;
}

export function RequestCard({
  waitedSince,
  now,
  question,
  others,
  options,
  onKey,
  onTerminal,
  onInbox,
}: RequestCardProps) {
  const waited = waitedLabel(waitedSince, now);
  return (
    <View
      testID="request-card"
      accessibilityLabel="Waiting for reply"
      className="gap-[8px] rounded-grouped border-[0.5px] border-status-attention-ring bg-status-attention-dim px-[14px] pb-[14px] pt-[12px]"
    >
      <View className="flex-row items-center gap-[6px]">
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="h-[13px] w-[13px] items-center justify-center rounded-full border-[1.8px] border-status-attention"
        >
          <View className="h-[5px] w-[5px] rounded-full bg-status-attention" />
        </View>
        <Text className="flex-1 text-label font-semibold text-status-attention">
          {waited ? `Waiting for reply · ${waited}` : "Waiting for reply"}
        </Text>
        {others > 0 && (
          <Pressable
            testID="request-card-inbox"
            accessibilityRole="link"
            onPress={onInbox}
            hitSlop={12}
          >
            <Text className="text-label text-fg-muted">{others} more</Text>
          </Pressable>
        )}
      </View>
      <Text className="text-title font-semibold text-fg">{question}</Text>
      {options ? (
        <View className="gap-[6px]">
          {options.map((option) => (
            <Pressable
              key={option.key}
              testID={`request-card-option-${option.key}`}
              accessibilityRole="button"
              accessibilityLabel={`${option.key} ${option.text}`}
              onPress={() => onKey(option.key)}
              className="h-[44px] flex-row items-center gap-[12px] rounded-xl bg-fill-key px-[14px] active:bg-fill-key-active"
            >
              <Text className="font-mono text-label text-fg-subtle">{option.key}</Text>
              <Text numberOfLines={1} className="min-w-0 flex-1 text-title text-fg">
                {option.text}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <View className="flex-row flex-wrap items-center gap-[6px]">
          {REQUEST_KEYS.map((item) => (
            <Pressable
              key={item.key}
              testID={`request-card-key-${item.key}`}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              onPress={() => onKey(item.key)}
              className="h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-fill-key px-[10px] active:bg-fill-key-active"
            >
              <Text className="text-body text-fg font-mono-medium">{item.glyph}</Text>
            </Pressable>
          ))}
          <View className="flex-1" />
          <Pressable
            testID="request-card-terminal"
            accessibilityRole="link"
            onPress={onTerminal}
            className="h-[44px] justify-center px-[2px]"
          >
            <Text className="text-body font-medium text-accent">Handle in terminal</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
