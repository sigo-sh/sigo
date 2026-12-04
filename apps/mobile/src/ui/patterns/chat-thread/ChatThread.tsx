// iOS 对话视图（IOSChat 画板，决策 0028–0034）：导航栏下方的玻璃分段控件 `终端 | 对话`，消息贴底排列，
// 终端等你回复时输入框上方固定请求卡片。输入框是系统输入框（中文输入法直接可用），对话里没有按键栏。
// 只做展示：不读对话记录、不直接写终端，全部经回调交给调用方。页头（返回、标题、窗格地图）归屏幕壳。
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { GlassBackdrop } from "../../primitives/glass-backdrop/GlassBackdrop.tsx";
import { Icon } from "../../primitives/icon/Icon.tsx";
import { ChatComposer } from "../chat-composer/ChatComposer.tsx";
import { ChatSurface } from "../chat/ChatSurface.tsx";
import { RequestCard, type RequestCardProps } from "../request-card/RequestCard.tsx";
import type { ChatEntry, ChatTool } from "./chatThreadTypes.ts";

/** 请求卡片的数据；回调由 ChatThread 的 `onKey` / `onTerminal` / `onInbox` 给。 */
export type ChatRequest = Omit<RequestCardProps, "onKey" | "onTerminal" | "onInbox">;

export interface ChatThreadProps {
  readonly entries: readonly ChatEntry[];
  /** 终端 blocked 时的请求卡片；`requestMode` 由有没有 `options` 决定。 */
  readonly request?: ChatRequest | undefined;
  /** 发送输入框里的文字（已去掉首尾空白，非空）。发送即接管，送到同一个终端。 */
  readonly onSend: (text: string) => void;
  /** 请求卡片上按下的键或选项。 */
  readonly onKey: (key: string) => void;
  /** 分段控件「终端」和请求卡片「在终端处理」：切到终端页。 */
  readonly onTerminal: () => void;
  /** 请求卡片「还有 N 个」：跳回 Inbox。 */
  readonly onInbox: () => void;
  /** 输入框左侧「附加图片或粘贴截图」；不传不显示。 */
  readonly onAttach?: (() => void) | undefined;
}

export function ChatThread({
  entries,
  request,
  onSend,
  onKey,
  onTerminal,
  onInbox,
  onAttach,
}: ChatThreadProps) {
  const [draft, setDraft] = useState("");
  function send() {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft("");
  }
  return (
    <ChatSurface
      banner={<ChatViewSwitch onTerminal={onTerminal} />}
      footer={
        <View className="gap-[10px]">
          {request && (
            <View className="px-[12px]">
              <RequestCard {...request} onKey={onKey} onTerminal={onTerminal} onInbox={onInbox} />
            </View>
          )}
          <ChatComposer
            value={draft}
            onChangeText={setDraft}
            placeholder="Message claude"
            onSend={send}
            onStop={() => undefined}
            busy={false}
            ready
            sendLabel="Send"
            stopLabel="Stop"
            {...(onAttach && {
              onPickUpload: { label: "Attach image or paste screenshot", onPress: onAttach },
            })}
            testID="chat-thread-composer"
          />
        </View>
      }
    >
      {(footerHeight) => (
        <ScrollView
          testID="chat-thread-messages"
          contentContainerClassName="grow justify-end gap-[14px] px-[16px]"
          contentContainerStyle={{ paddingBottom: footerHeight + 14 }}
        >
          {entries.map((entry) => (
            <ChatEntryView key={entry.id} entry={entry} />
          ))}
        </ScrollView>
      )}
    </ChatSurface>
  );
}

/** 玻璃分段控件：「对话」是当前页，「终端」切到终端页（IOSTerminal）。 */
function ChatViewSwitch({ onTerminal }: { onTerminal: () => void }) {
  return (
    <View className="items-center pb-[12px] pt-[6px]">
      <View
        testID="chat-thread-view-switch"
        accessibilityRole="tablist"
        accessibilityLabel="View"
        className="h-[34px] flex-row rounded-full border-[0.5px] border-line-glass p-[2px]"
      >
        <GlassBackdrop shape="capsule" />
        <Pressable
          testID="chat-thread-view-terminal"
          accessibilityRole="tab"
          accessibilityState={{ selected: false }}
          onPress={onTerminal}
          className="h-[28px] w-[68px] items-center justify-center rounded-full"
        >
          <Text className="text-label font-medium text-fg-muted">Terminal</Text>
        </Pressable>
        <View
          testID="chat-thread-view-chat"
          accessibilityRole="tab"
          accessibilityState={{ selected: true }}
          className="h-[28px] w-[68px] items-center justify-center rounded-full bg-fill-selected"
        >
          <Text className="text-label font-semibold text-fg">Chat</Text>
        </View>
      </View>
    </View>
  );
}

function ChatEntryView({ entry }: { entry: ChatEntry }) {
  switch (entry.kind) {
    case "separator":
      return (
        <View
          accessibilityRole="text"
          accessibilityLabel={entry.label}
          className="flex-row items-center gap-[10px]"
        >
          <View className="h-[0.5px] flex-1 bg-line-hair" />
          <Text className="text-caption text-fg-subtle">
            {entry.label} · {entry.time}
          </Text>
          <View className="h-[0.5px] flex-1 bg-line-hair" />
        </View>
      );
    case "user":
      return (
        <View className="max-w-[80%] self-end rounded-[18px] bg-surface-card-plain px-[14px] py-[9px]">
          <Text className="text-callout text-fg">{entry.text}</Text>
        </View>
      );
    case "agent":
      return (
        <Text className="text-callout text-fg">
          {entry.spans.map((span, index) =>
            typeof span === "string" ? (
              span
            ) : (
              <Text
                // 片段没有稳定 id：整条消息只按块追加（决策 0033），不会中间插入，顺序就是身份。
                // oxlint-disable-next-line react/no-array-index-key -- 片段按块追加，顺序即身份
                key={index}
                className="rounded-sm bg-fill-key font-mono text-keycap text-accent"
              >
                {span.code}
              </Text>
            ),
          )}
        </Text>
      );
    case "tools":
      return (
        <View className="-mx-[8px]">
          {entry.tools.map((tool) => (
            <ChatToolRow key={tool.id} tool={tool} />
          ))}
        </View>
      );
    case "checklist":
      return (
        <View className="gap-[6px]">
          <Text className="text-callout text-fg">{entry.title}</Text>
          {entry.items.map((item) => (
            <View key={item.id} className="flex-row items-center gap-[8px]">
              <View className="h-[7px] w-[7px] rounded-full bg-status-done" />
              <Text className="w-[76px] font-mono text-label text-fg-muted">{item.id}</Text>
              <Text className="text-body text-fg-muted">{item.label}</Text>
            </View>
          ))}
        </View>
      );
  }
}

const TOOL_ICONS = {
  command: "terminal-outline",
  file: "document-text-outline",
  thinking: "time-outline",
} as const;

function ChatToolRow({ tool }: { tool: ChatTool }) {
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(false);
  return (
    <View>
      <Pressable
        testID={`chat-thread-tool-${tool.id}`}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={[tool.label, tool.summary, tool.done ? "Done" : undefined]
          .filter(Boolean)
          .join(", ")}
        onPress={() => setExpanded(!expanded)}
        className="h-[40px] flex-row items-center gap-[9px] rounded-lg px-[8px] active:bg-fill-key"
      >
        <Icon
          name={expanded ? "chevron-down" : "chevron-forward"}
          size={11}
          color={colors.fgSubtle}
        />
        <Icon name={TOOL_ICONS[tool.kind]} size={15} color={colors.fgMuted} />
        <Text
          className={
            tool.kind === "command"
              ? "font-mono text-label text-fg"
              : tool.kind === "thinking"
                ? "flex-1 text-body text-fg-subtle"
                : "text-body text-fg"
          }
        >
          {tool.label}
        </Text>
        {tool.kind !== "thinking" && (
          <Text numberOfLines={1} className="min-w-0 flex-1 text-body text-fg-subtle">
            {tool.summary}
          </Text>
        )}
        {tool.done && <View className="h-[7px] w-[7px] rounded-full bg-status-done" />}
      </Pressable>
      {expanded && tool.detail && (
        <Text className="ml-[36px] font-mono text-label text-fg-muted">{tool.detail}</Text>
      )}
    </View>
  );
}
