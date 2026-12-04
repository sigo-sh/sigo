// Gallery: chat composite components. Messages, timestamps, and reactions come from fixed fixtures.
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

/** Card renderers are registered by the shell; Gallery registers a minimal request card reading fixture copy. */
const REGISTRY: ChatCardRegistry = {
  renderers: {
    request: () => (
      <View className="rounded-card bg-surface-card p-3">
        <Text className="text-body text-fg">{REQUEST_TEXT}</Text>
      </View>
    ),
  },
  fallback: (kind) => <Text className="text-caption text-fg-muted">{`Unknown card: ${kind}`}</Text>,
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
      placeholder="Reply to claude"
      onSend={() => setValue("")}
      onStop={noop}
      busy={busy}
      ready
      sendLabel="Send"
      stopLabel="Stop"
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
      placeholder="Reply to claude"
      onSend={noop}
      onStop={noop}
      busy={false}
      ready
      allowEmptySend
      attachment={{
        fileName: "screenshot.png",
        detail: "1.2 MB",
        note: "Attachment exceeds size limit",
        invalid: true,
        onRemove: noop,
      }}
      onPickUpload={{ label: "Add attachment", onPress: noop }}
      sendLabel="Send"
      stopLabel="Stop"
      placement="inline"
      testID="gallery-composer-attachment"
    />
  );
}

function TerminalComposerDemo() {
  const [value, setValue] = useState("Continue");
  const [expanded, setExpanded] = useState(true);
  return (
    <ChatComposer
      value={value}
      onChangeText={setValue}
      placeholder="Reply"
      onSend={noop}
      onStop={noop}
      busy={false}
      ready
      leadingAction={
        <GlassIconButton name="clipboard-outline" accessibilityLabel="Paste" onPress={noop} />
      }
      keysExpanded={expanded}
      onToggleKeys={() => setExpanded((current) => !current)}
      header={expanded ? <TerminalKeyBar onKeys={noop} /> : undefined}
      sendLabel="Send"
      stopLabel="Stop"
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
        label: `platform=ios, requestMode=${mode}`,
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
        label: "Only request, just started waiting (others=0)",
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
        label: "Messages and composer only (no request)",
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
              <Text className="text-body text-fg-on-primary">My message</Text>
            </Bubble>
            <Bubble mine={false}>
              <Text className="text-body text-fg">Their message</Text>
            </Bubble>
            <Bubble mine={false} dimmed italic>
              <Text className="text-body text-fg-muted">Message removed</Text>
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
        label: "Heading / bold / link / list / table",
        render: () => <RichText text={RICH_TEXT} onOpenEntity={noop} />,
      },
    ],
  },
  {
    component: "MessageRow",
    states: [
      { label: "Theirs + reactions", render: () => <Row message={MESSAGES.theirs} mine={false} /> },
      { label: "Mine + quote", render: () => <Row message={MESSAGES.mine} mine /> },
      { label: "Rich text", render: () => <Row message={MESSAGES.rich} mine={false} /> },
      { label: "status=sending", render: () => <Row message={MESSAGES.sending} mine /> },
      { label: "status=failed", render: () => <Row message={MESSAGES.failed} mine /> },
      {
        label: "status=streaming + edited",
        render: () => <Row message={MESSAGES.streaming} mine={false} />,
      },
      { label: "removed", render: () => <Row message={MESSAGES.removed} mine={false} /> },
      { label: "Card content", render: () => <Row message={MESSAGES.card} mine={false} /> },
    ],
  },
  {
    component: "ChatCardRegistryProvider",
    states: [
      {
        label: "Registered request card",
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
        label: "Registered / fallback",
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
      { label: "Today", render: () => <DateDivider mark={TIME_MARK_TODAY} now={FIXED_NOW} /> },
      {
        label: "With date",
        render: () => <DateDivider mark={TIME_MARK_EARLIER} now={FIXED_NOW} />,
      },
    ],
  },
  {
    component: "ReactionBar",
    states: [
      {
        label: "Interactive",
        render: () => <ReactionBar reactions={REACTIONS} readOnly={false} onReact={noop} />,
      },
      {
        label: "Non-interactive",
        render: () => <ReactionBar reactions={REACTIONS} readOnly onReact={noop} />,
      },
    ],
  },
  {
    component: "ReplyQuote",
    states: [
      { label: "Original", render: () => <ReplyQuote reply={REPLY_REF} mine={false} /> },
      {
        label: "Deleted original",
        render: () => (
          <ReplyQuote reply={REMOVED_REPLY_REF} mine unavailableLabel="Original message deleted" />
        ),
      },
    ],
  },
  {
    component: "ReplyPreview",
    states: [
      {
        label: "Replying",
        render: () => (
          <ReplyPreview
            authorName="claude"
            excerpt={REPLY_REF.excerpt}
            label="Reply"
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
        label: "Actions + quick reactions",
        render: () => (
          <MessageActions
            actions={ACTIONS}
            reactions={REACTIONS}
            quickReactions={["👍", "🎉", "👀"]}
            labels={{ remove: "Delete" }}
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
        label: "Selected / disabled",
        render: () => (
          <TriggerPicker
            testID="gallery-trigger"
            title="Assign to"
            options={TRIGGER_OPTIONS}
            onPick={noop}
          />
        ),
      },
      {
        label: "Loading",
        render: () => (
          <TriggerPicker testID="gallery-trigger-loading" options={[]} loading onPick={noop} />
        ),
      },
      {
        label: "Empty",
        render: () => (
          <TriggerPicker
            testID="gallery-trigger-empty"
            options={[]}
            emptyText="No available agents."
            onPick={noop}
          />
        ),
      },
    ],
  },
  {
    component: "ChatComposer",
    states: [
      { label: "Empty", render: () => <ComposerDemo busy={false} initial="" /> },
      { label: "With draft", render: () => <ComposerDemo busy={false} initial="Continue" /> },
      { label: "busy (stoppable)", render: () => <ComposerDemo busy initial="" /> },
      { label: "locked", render: () => <ComposerDemo busy={false} initial="" locked /> },
      { label: "Invalid attachment", render: () => <ComposerAttachmentDemo /> },
      { label: "Terminal key toggle + key bar", render: () => <TerminalComposerDemo /> },
      { label: "Sending", render: () => <ComposerDemo busy={false} initial="Continue" sending /> },
    ],
  },
  {
    component: "ChatSurface",
    states: [
      {
        label: "Messages + bottom composer",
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
