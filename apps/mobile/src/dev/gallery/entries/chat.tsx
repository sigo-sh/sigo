// Gallery：聊天组合件。消息、时间、反应都来自固定 fixture。
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";

import {
  Bubble,
  CardSlot,
  ChatCardRegistryProvider,
  ChatComposer,
  ChatSurface,
  ChatThread,
  DateDivider,
  GlassIconButton,
  MessageActions,
  MessageRow,
  ReactionBar,
  ReplyPreview,
  ReplyQuote,
  RequestCard,
  RichText,
  TerminalKeyBar,
  TriggerPicker,
  type ChatAction,
  type ChatCardRegistry,
  type ChatMessageView,
} from "../../../ui/index.ts";
import {
  CHAT_REQUEST,
  CHAT_REQUEST_OPTIONS,
  CHAT_THREAD_ENTRIES,
  FIXED_NOW,
  MESSAGES,
  noop,
  REACTIONS,
  REMOVED_REPLY_REF,
  REPLY_REF,
  REQUEST_TEXT,
  RICH_TEXT,
  TIME_MARK_EARLIER,
  TIME_MARK_TODAY,
  TRIGGER_OPTIONS,
} from "../fixtures.ts";
import type { GalleryEntry } from "../gallery-types.ts";

const ACTIONS: readonly ChatAction[] = ["copy", "reply", "react", "remove"];

/** 卡片渲染由壳注册；Gallery 只放一个读 fixture 文案的请求卡。 */
const REGISTRY: ChatCardRegistry = {
  renderers: {
    request: () => (
      <View className="rounded-card bg-surface-card p-3">
        <Text className="text-body text-fg">{REQUEST_TEXT}</Text>
      </View>
    ),
  },
  fallback: (kind) => <Text className="text-caption text-fg-muted">{`未知卡片：${kind}`}</Text>,
};

function WithRegistry({ children }: { children: ReactNode }) {
  return <ChatCardRegistryProvider registry={REGISTRY}>{children}</ChatCardRegistryProvider>;
}

function Row({ message, mine }: { message: ChatMessageView; mine: boolean }) {
  return (
    <WithRegistry>
      <MessageRow message={message} mine={mine} actions={ACTIONS} onAction={noop} onReact={noop} />
    </WithRegistry>
  );
}

function ComposerDemo({
  busy,
  initial,
  locked,
  sending,
}: {
  busy: boolean;
  initial: string;
  locked?: boolean;
  sending?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ChatComposer
      value={value}
      onChangeText={setValue}
      placeholder="回复 claude"
      onSend={() => setValue("")}
      onStop={noop}
      busy={busy}
      ready
      sendLabel="发送"
      stopLabel="停止"
      placement="inline"
      testID="gallery-composer"
      {...(locked === true && { locked })}
      {...(sending === true && { sending })}
    />
  );
}

function ComposerAttachmentDemo() {
  const [value, setValue] = useState("");
  return (
    <ChatComposer
      value={value}
      onChangeText={setValue}
      placeholder="回复 claude"
      onSend={noop}
      onStop={noop}
      busy={false}
      ready
      allowEmptySend
      attachment={{
        fileName: "screenshot.png",
        detail: "1.2 MB",
        note: "附件超过上限",
        invalid: true,
        onRemove: noop,
      }}
      onPickUpload={{ label: "添加附件", onPress: noop }}
      sendLabel="发送"
      stopLabel="停止"
      placement="inline"
      testID="gallery-composer-attachment"
    />
  );
}

function TerminalComposerDemo() {
  const [value, setValue] = useState("继续");
  const [expanded, setExpanded] = useState(true);
  return (
    <ChatComposer
      value={value}
      onChangeText={setValue}
      placeholder="回复"
      onSend={noop}
      onStop={noop}
      busy={false}
      ready
      leadingAction={
        <GlassIconButton name="clipboard-outline" accessibilityLabel="粘贴" onPress={noop} />
      }
      keysExpanded={expanded}
      onToggleKeys={() => setExpanded((current) => !current)}
      header={expanded ? <TerminalKeyBar onKeys={noop} /> : undefined}
      sendLabel="发送"
      stopLabel="停止"
      placement="inline"
      testID="gallery-composer-terminal"
    />
  );
}

const REQUEST_MODES = [
  { mode: "keys", options: undefined },
  { mode: "options", options: CHAT_REQUEST_OPTIONS },
] as const;

export const chatEntries: readonly GalleryEntry[] = [
  {
    component: "RequestCard",
    states: [
      ...REQUEST_MODES.map(({ mode, options }) => ({
        label: `platform=ios，requestMode=${mode}`,
        render: () => (
          <RequestCard
            {...CHAT_REQUEST}
            options={options}
            onKey={noop}
            onTerminal={noop}
            onInbox={noop}
          />
        ),
      })),
      {
        label: "只剩这一个、刚开始等（others=0）",
        render: () => (
          <RequestCard
            {...CHAT_REQUEST}
            waitedSince={CHAT_REQUEST.now}
            others={0}
            onKey={noop}
            onTerminal={noop}
            onInbox={noop}
          />
        ),
      },
    ],
  },
  {
    component: "ChatThread",
    states: [
      ...REQUEST_MODES.map(({ mode, options }) => ({
        label: `IOSChat requestMode=${mode}`,
        render: () => (
          <View className="h-[720px]">
            <ChatThread
              entries={CHAT_THREAD_ENTRIES}
              request={{ ...CHAT_REQUEST, options }}
              onSend={noop}
              onKey={noop}
              onTerminal={noop}
              onInbox={noop}
              onAttach={noop}
            />
          </View>
        ),
      })),
      {
        label: "没有请求时只有消息和输入框",
        render: () => (
          <View className="h-[520px]">
            <ChatThread
              entries={CHAT_THREAD_ENTRIES}
              onSend={noop}
              onKey={noop}
              onTerminal={noop}
              onInbox={noop}
            />
          </View>
        ),
      },
    ],
  },
  {
    component: "Bubble",
    states: [
      {
        label: "mine / theirs / dimmed / italic",
        render: () => (
          <View className="gap-2">
            <Bubble mine>
              <Text className="text-body text-fg-on-primary">我的消息</Text>
            </Bubble>
            <Bubble mine={false}>
              <Text className="text-body text-fg">对方的消息</Text>
            </Bubble>
            <Bubble mine={false} dimmed italic>
              <Text className="text-body text-fg-muted">消息已撤回</Text>
            </Bubble>
          </View>
        ),
      },
    ],
  },
  {
    component: "RichText",
    states: [
      {
        label: "标题 / 粗体 / 链接 / 列表 / 表格",
        render: () => <RichText text={RICH_TEXT} onOpenEntity={noop} />,
      },
    ],
  },
  {
    component: "MessageRow",
    states: [
      { label: "对方 + 反应", render: () => <Row message={MESSAGES.theirs} mine={false} /> },
      { label: "我的 + 引用", render: () => <Row message={MESSAGES.mine} mine /> },
      { label: "富文本", render: () => <Row message={MESSAGES.rich} mine={false} /> },
      { label: "status=sending", render: () => <Row message={MESSAGES.sending} mine /> },
      { label: "status=failed", render: () => <Row message={MESSAGES.failed} mine /> },
      {
        label: "status=streaming + edited",
        render: () => <Row message={MESSAGES.streaming} mine={false} />,
      },
      { label: "removed", render: () => <Row message={MESSAGES.removed} mine={false} /> },
      { label: "卡片内容", render: () => <Row message={MESSAGES.card} mine={false} /> },
    ],
  },
  {
    component: "ChatCardRegistryProvider",
    states: [
      {
        label: "注册请求卡",
        render: () => (
          <WithRegistry>
            <CardSlot kind="request" payload={null} />
          </WithRegistry>
        ),
      },
    ],
  },
  {
    component: "CardSlot",
    states: [
      {
        label: "已注册 / 未注册回落",
        render: () => (
          <WithRegistry>
            <View className="gap-2">
              <CardSlot kind="request" payload={null} />
              <CardSlot kind="unknown" payload={null} />
            </View>
          </WithRegistry>
        ),
      },
    ],
  },
  {
    component: "DateDivider",
    states: [
      { label: "今天", render: () => <DateDivider mark={TIME_MARK_TODAY} now={FIXED_NOW} /> },
      { label: "带日期", render: () => <DateDivider mark={TIME_MARK_EARLIER} now={FIXED_NOW} /> },
    ],
  },
  {
    component: "ReactionBar",
    states: [
      {
        label: "可点",
        render: () => <ReactionBar reactions={REACTIONS} readOnly={false} onReact={noop} />,
      },
      {
        label: "只读",
        render: () => <ReactionBar reactions={REACTIONS} readOnly onReact={noop} />,
      },
    ],
  },
  {
    component: "ReplyQuote",
    states: [
      { label: "原文", render: () => <ReplyQuote reply={REPLY_REF} mine={false} /> },
      {
        label: "原文已删",
        render: () => <ReplyQuote reply={REMOVED_REPLY_REF} mine unavailableLabel="原消息已删除" />,
      },
    ],
  },
  {
    component: "ReplyPreview",
    states: [
      {
        label: "回复中",
        render: () => (
          <ReplyPreview
            authorName="claude"
            excerpt={REPLY_REF.excerpt}
            label="回复"
            onCancel={noop}
          />
        ),
      },
    ],
  },
  {
    component: "MessageActions",
    states: [
      {
        label: "动作 + 快捷反应",
        render: () => (
          <MessageActions
            actions={ACTIONS}
            reactions={REACTIONS}
            quickReactions={["👍", "🎉", "👀"]}
            labels={{ remove: "删除" }}
            onAction={noop}
            onReact={noop}
            onClose={noop}
          />
        ),
      },
    ],
  },
  {
    component: "TriggerPicker",
    states: [
      {
        label: "选中 / 禁用",
        render: () => (
          <TriggerPicker
            testID="gallery-trigger"
            title="交给谁"
            options={TRIGGER_OPTIONS}
            onPick={noop}
          />
        ),
      },
      {
        label: "加载中",
        render: () => (
          <TriggerPicker testID="gallery-trigger-loading" options={[]} loading onPick={noop} />
        ),
      },
      {
        label: "空",
        render: () => (
          <TriggerPicker
            testID="gallery-trigger-empty"
            options={[]}
            emptyText="没有可用的 agent。"
            onPick={noop}
          />
        ),
      },
    ],
  },
  {
    component: "ChatComposer",
    states: [
      { label: "空", render: () => <ComposerDemo busy={false} initial="" /> },
      { label: "有草稿", render: () => <ComposerDemo busy={false} initial="继续" /> },
      { label: "busy（可停止）", render: () => <ComposerDemo busy initial="" /> },
      { label: "locked", render: () => <ComposerDemo busy={false} initial="" locked /> },
      { label: "附件无效", render: () => <ComposerAttachmentDemo /> },
      { label: "终端按键入口 + 按键栏", render: () => <TerminalComposerDemo /> },
      { label: "发送中", render: () => <ComposerDemo busy={false} initial="继续" sending /> },
    ],
  },
  {
    component: "ChatSurface",
    states: [
      {
        label: "消息区 + 底部输入",
        render: () => (
          <View className="h-[320px]">
            <WithRegistry>
              <ChatSurface footer={<ComposerDemo busy={false} initial="" />}>
                {() => (
                  <View className="gap-2 p-2">
                    <MessageRow
                      message={MESSAGES.theirs}
                      mine={false}
                      actions={ACTIONS}
                      onAction={noop}
                      onReact={noop}
                    />
                    <MessageRow
                      message={MESSAGES.mine}
                      mine
                      actions={ACTIONS}
                      onAction={noop}
                      onReact={noop}
                    />
                  </View>
                )}
              </ChatSurface>
            </WithRegistry>
          </View>
        ),
      },
    ],
  },
];
