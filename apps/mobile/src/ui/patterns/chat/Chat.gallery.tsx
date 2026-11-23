// 统一聊天界面（ADR-0365 §4，SIG-246）：Web / mobile 同一套消息视图的 mobile 渲染器。
// 只依赖结构类型（`./types`），卡片 / 附件 / 来源文案由壳经插槽注入。
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Bubble } from "./Bubble";
import { CardSlot, ChatCardRegistryProvider } from "./CardSlot";
import { ChatSurface } from "./ChatSurface";
import type { ChatMessageView } from "./chatTypes";
import { DateDivider } from "./DateDivider";
import { MessageActions } from "./MessageActions";
import { MessageRow } from "./MessageRow";
import { ReactionBar } from "./ReactionBar";
import { ReplyPreview, ReplyQuote } from "./ReplyPreview";
import { RichText } from "./RichText";
import { TriggerPicker } from "./TriggerPicker";

const NOW = Date.parse("2026-11-08T10:24:00.000Z");

const theirs: ChatMessageView = {
  id: "m1",
  seq: 1,
  author: { kind: "human", id: "u2" },
  content: [
    {
      type: "text",
      text: [
        {
          kind: "paragraph",
          inlines: [
            { kind: "text", text: "Watching " },
            { kind: "bold", text: "HYPE" },
            { kind: "text", text: " — see " },
            {
              kind: "entity",
              text: "hyperliquid.xyz",
              entity: {
                kind: "link",
                start: 24,
                end: 39,
                href: "https://hyperliquid.xyz",
              },
            },
          ],
        },
      ],
    },
  ],
  replyTo: null,
  reactions: [{ emoji: "👍", count: 2, mine: true }],
  status: "sent",
  statusReason: null,
  edited: false,
  removed: null,
  underReview: null,
  createdAt: "2026-11-08T10:24:00.000Z",
};

const mine: ChatMessageView = {
  ...theirs,
  id: "m2",
  seq: 2,
  author: { kind: "human", id: "u1" },
  content: [
    {
      type: "text",
      text: [{ kind: "paragraph", inlines: [{ kind: "text", text: "On it." }] }],
    },
  ],
  replyTo: {
    id: "m1",
    authorId: "u2",
    excerpt: "Watching HYPE",
    removed: false,
  },
  reactions: [],
  edited: true,
};

const removed: ChatMessageView = {
  ...theirs,
  id: "m3",
  seq: 3,
  content: [],
  reactions: [],
  removed: "moderator",
};

const rejected: ChatMessageView = {
  ...mine,
  id: "m4",
  seq: null,
  status: "rejected",
  statusReason: "peer-unreachable",
  edited: false,
  replyTo: null,
};

function Conversation() {
  return (
    <View className="bg-background h-[460px]">
      <ChatSurface
        banner={
          <DateDivider
            mark={{ messageId: "m1", iso: "2026-11-08T10:24:00.000Z", withDay: true }}
            now={NOW}
          />
        }
        footer={
          <ReplyPreview authorName="Kai" excerpt="Watching HYPE" onCancel={() => undefined} />
        }
      >
        {() => (
          <View className="gap-4 px-gutter py-3">
            <MessageRow
              message={theirs}
              mine={false}
              actions={["react", "reply", "report"]}
              onAction={() => undefined}
              onReact={() => undefined}
              onOpenActions={() => undefined}
            />
            <MessageRow
              message={mine}
              mine
              actions={["react", "reply", "edit", "remove"]}
              onAction={() => undefined}
              onReact={() => undefined}
              onOpenActions={() => undefined}
            />
            <MessageRow
              message={removed}
              mine={false}
              actions={[]}
              onAction={() => undefined}
              onReact={() => undefined}
            />
            <MessageRow
              message={rejected}
              mine
              actions={[]}
              onAction={() => undefined}
              onReact={() => undefined}
              labels={{ rejected: "Not delivered. This person can't receive your messages." }}
            />
          </View>
        )}
      </ChatSurface>
    </View>
  );
}

function Actions() {
  return (
    <View className="bg-background pb-8">
      <MessageActions
        actions={["react", "reply", "edit", "remove", "report"]}
        reactions={[{ emoji: "👍", count: 2, mine: true }]}
        quickReactions={["👍", "❤️", "😂", "😮", "😢", "🙏"]}
        labels={{ remove: "Unsend…" }}
        onAction={() => undefined}
        onReact={() => undefined}
        onClose={() => undefined}
      />
    </View>
  );
}

function Cards() {
  return (
    <ChatCardRegistryProvider
      registry={{
        renderers: {
          "social/position": () => (
            <View className="bg-card rounded-card w-[220px] p-3">
              <Text className="text-caption text-muted-foreground">Position</Text>
              <Text className="text-body text-foreground">HYPE · Long 3×</Text>
            </View>
          ),
        },
      }}
    >
      <View className="gap-3 p-4">
        <CardSlot kind="social/position" payload={{}} />
        <CardSlot kind="bot/proposal" payload={{}} />
        <Bubble mine={false}>
          <RichText
            text={[
              {
                kind: "paragraph",
                inlines: [{ kind: "text", text: "Bubble with rich text" }],
              },
            ]}
          />
        </Bubble>
        <ReplyQuote
          reply={{ id: "m1", authorId: "u2", excerpt: "Watching HYPE", removed: false }}
          mine={false}
        />
        <ReactionBar
          reactions={[
            { emoji: "👍", count: 2, mine: true },
            { emoji: "🔥", count: 1, mine: false },
          ]}
          readOnly={false}
          onReact={() => undefined}
        />
      </View>
    </ChatCardRegistryProvider>
  );
}

function Picker() {
  return (
    <View className="gap-3 p-4">
      <TriggerPicker
        testID="gallery-trigger-picker"
        title="Mention"
        options={[
          { id: "u1", label: "@kai", hint: "Kai", selected: true },
          { id: "u2", label: "@zhen", hint: "Zhen" },
          { id: "u3", label: "@bot", hint: "Sigla Bot", disabled: true },
        ]}
        onPick={() => undefined}
      />
      <TriggerPicker
        testID="gallery-trigger-picker-empty"
        title="Skills"
        options={[]}
        emptyText="No matching skills"
        onPick={() => undefined}
      />
    </View>
  );
}

export const story = defineStory({
  components: [
    "Bubble",
    "CardSlot",
    "ChatCardRegistryProvider",
    "ChatSurface",
    "DateDivider",
    "MessageActions",
    "MessageRow",
    "ReactionBar",
    "ReplyPreview",
    "ReplyQuote",
    "RichText",
    "TriggerPicker",
  ],
  summary:
    "统一聊天界面的 mobile 渲染器：消息行（气泡 / 卡片 / 附件 / 表情 / 状态行）、长按动作菜单、输入框上方的回复条与时间分隔。只按结构类型与来源算好的 actions 渲染，不 import 任何 context。",
  cases: [
    { label: "会话（收发 / 墓碑 / 未送达）", Demo: Conversation },
    { label: "消息动作菜单", Demo: Actions },
    { label: "卡片插槽 · 气泡 · 表情", Demo: Cards },
    { label: "触发候选面板（@ / $ / 技能）", Demo: Picker },
  ],
});
