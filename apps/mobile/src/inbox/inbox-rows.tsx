import {
  sameTerminalReference,
  type InboxEntry,
  type InboxMarkAction,
  type InboxSection,
  type TerminalReference,
} from "@sigo/terminals/contract";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import {
  Callout,
  Icon,
  ListSectionHeader,
  SpaceTile,
  spaceTileTone,
  STATUS_LABEL,
  StatusDot,
  SummaryCard,
  SwipeActions,
  Tag,
  UnreadTitle,
  unreadLabel,
  useListItemInsets,
  type SwipeAction,
} from "../ui/index.ts";
import { replyNoticeAction } from "./card-reply.ts";
import { elapsed, entryMeta, kindLabel, tileLetter, tileName } from "./inbox-view.ts";
import { CARD_REPLY_KEYS, cardKeyLabel, keyGlyph, staleCopy } from "./quick-reply-view.ts";
import { useCardReply } from "./use-card-reply.ts";

// Inbox 的分组与摘要卡（决策 0036）：iOS 按 IOSInbox、Android 按 AndroidInbox 画板。
// 卡片字段来自现成的 Inbox 投影：组名、状态点、标题、问题 / 最后摘要、耗时和 entryMeta（cwd 目录名 +
// 电脑名）。等你处理的卡直接带 1–3 / ⏎ / esc 回复键，不高亮任何选项；点卡片进终端，长按看终端末尾。
// 左滑只放无害操作：已读、1 小时后（只对等你处理）；读屏用户经同名的无障碍动作做同样的事。
// 行骨架、组名、缩进归组件库 ListSectionHeader / SummaryCard，两端都显示中文时长。

export interface RowContext {
  service: URL;
  computers: ReadonlyMap<string, { name: string; offline: boolean }>;
  now: number;
  disabled: boolean;
  sidebar: boolean;
  /** 宽窗口侧栏里高亮的终端（右栏正在看的那个）。 */
  selected: TerminalReference | undefined;
  connectionToken: (reference: TerminalReference) => symbol | undefined;
  onOpen: (entry: InboxEntry) => void;
  /** 直接打开终端，不再向 core 核对请求（核对会把已处理的请求挡在「这项请求已处理」）。 */
  onOpenTerminal: (entry: InboxEntry) => void;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
  /** 长按等你处理的请求：打开快速回复看终端末尾。 */
  onQuickReply: (entry: InboxEntry) => void;
  /** 访问已失效时去 Spaces 重新打开这台电脑。 */
  onShowInSpaces: (entry: InboxEntry) => void;
}

/** 条目可做的无害标记：没读过的可标已读，等你处理且没在稍后提醒中的可 1 小时后提醒。 */
function markActions(entry: InboxEntry, context: RowContext): SwipeAction<InboxMarkAction>[] {
  const actions: SwipeAction<InboxMarkAction>[] = [];
  if (!entry.mark.read)
    actions.push({
      key: "read",
      label: "Mark read",
      icon: "checkmark",
      tone: "neutral",
      onPress: () => context.onMark(entry, "read"),
    });
  if (entry.group === "attention" && entry.mark.snoozedUntil === null)
    actions.push({
      key: "snooze",
      label: "Remind in 1 hour",
      icon: "time-outline",
      tone: "primary",
      onPress: () => context.onMark(entry, "snooze"),
    });
  return actions;
}

function entryTestId(entry: InboxEntry) {
  return `inbox-entry-${entry.reference.environmentId}-${entry.reference.address}`;
}

/** 卡内回复的提示：过期不发送、核对失败、结果未知都不自动重发，给出的下一步各有出口。 */
function ReplyNotice({
  entry,
  context,
  reply,
}: {
  entry: InboxEntry;
  context: RowContext;
  reply: ReturnType<typeof useCardReply>;
}) {
  if (reply.state.kind === "idle" || reply.state.kind === "checking") return null;
  const action = (label: string, onPress: () => void) =>
    replyNoticeAction(context.disabled, { label, onPress });
  if (reply.state.kind === "sent") {
    const next = action("Open terminal", () => context.onOpenTerminal(entry));
    return (
      <Callout
        tone="accent"
        alert
        testID={`${entryTestId(entry)}-sent`}
        {...(next && { action: next })}
      >
        Sent. Waiting for terminal update.
      </Callout>
    );
  }
  if (reply.state.kind === "stale") {
    const next = action("View details", () => context.onQuickReply(entry));
    return (
      <Callout
        tone="warning"
        alert
        testID={`${entryTestId(entry)}-stale`}
        {...(next && { action: next })}
      >
        {`${staleCopy(reply.state.stale, null).title}. Reply was not sent.`}
      </Callout>
    );
  }
  if (reply.state.kind === "failed") {
    return (
      <Callout tone="destructive" alert testID={`${entryTestId(entry)}-failed`}>
        Could not reach this computer. Nothing was sent.
      </Callout>
    );
  }
  if (reply.state.kind === "refused") {
    const next = action("Back to Spaces", () => context.onShowInSpaces(entry));
    return (
      <Callout
        tone="destructive"
        alert
        testID={`${entryTestId(entry)}-refused`}
        {...(next && { action: next })}
      >
        Not sent: access revoked. Return to Spaces and reopen this computer.
      </Callout>
    );
  }
  const next = action("Open terminal", () => context.onOpenTerminal(entry));
  return (
    <Callout
      tone="warning"
      alert
      testID={`${entryTestId(entry)}-unconfirmed`}
      {...(next && { action: next })}
    >
      Could not confirm delivery. Open the terminal to check before retrying.
    </Callout>
  );
}

function EntryRow({
  entry,
  helpers,
  context,
}: {
  entry: InboxEntry;
  helpers: number;
  context: RowContext;
}) {
  const computer = context.computers.get(entry.reference.environmentId);
  const unread = !entry.mark.read;
  const kind = kindLabel(entry);
  const ask = entry.group === "attention" ? entry.message : null;
  const offline = computer?.offline === true;
  const details = entryMeta(entry, helpers, computer);
  const meta = offline ? `${STATUS_LABEL[entry.group]} · ${details}` : details;
  const time = offline ? "" : elapsed(entry.since, context.now);
  const selected =
    context.selected !== undefined && sameTerminalReference(context.selected, entry.reference);
  const actions = offline || context.disabled ? [] : markActions(entry, context);
  const canReply =
    entry.state === "blocked" && entry.request !== null && !offline && !context.disabled;
  const reply = useCardReply(context.service, entry, {
    connectionToken: () => context.connectionToken(entry.reference),
  });
  const a11yActions = [
    ...(canReply ? [{ name: "reply", label: "Quick reply" }] : []),
    ...actions.map(({ key, label }) => ({ name: key, label })),
  ];
  return (
    <SwipeActions
      actions={actions}
      testID={`${entryTestId(entry)}-swipe`}
      {...(context.sidebar && { surface: "sidebar" })}
    >
      <SummaryCard
        attention={entry.group === "attention"}
        leading={
          <View style={offline && styles.dimmed}>
            <SpaceTile letter={tileLetter(entry)} tone={spaceTileTone(tileName(entry))} />
          </View>
        }
        title={
          <UnreadTitle unread={unread} numberOfLines={1} className="min-w-0 flex-1 text-title">
            {entry.title}
          </UnreadTitle>
        }
        status={<StatusDot status={entry.group} />}
        time={time}
        request={ask}
        tag={
          kind ? <Tag tone={entry.state === "error" ? "destructive" : "warning"}>{kind}</Tag> : null
        }
        meta={meta}
        selected={selected}
        {...(context.sidebar && { variant: "sidebar" })}
        disabled={context.disabled || offline}
        testID={entryTestId(entry)}
        accessibilityLabel={[
          entry.title,
          unreadLabel(unread),
          entry.mark.muted ? "Muted" : "",
          offline ? "" : STATUS_LABEL[entry.group],
          kind ?? "",
          time,
          ask ?? "",
          meta,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={{
          disabled: context.disabled || offline,
          selected,
        }}
        accessibilityActions={a11yActions}
        onAccessibilityAction={({ nativeEvent }) =>
          canReply && nativeEvent.actionName === "reply"
            ? context.onQuickReply(entry)
            : actions.find(({ key }) => key === nativeEvent.actionName)?.onPress()
        }
        onPress={() => context.onOpen(entry)}
        {...(canReply && { onLongPress: () => context.onQuickReply(entry) })}
        {...(canReply && {
          replyKeys: CARD_REPLY_KEYS.map((key) => ({
            glyph: keyGlyph(key),
            label: cardKeyLabel(key),
            testID: `${entryTestId(entry)}-key-${key}`,
            wide: key === "esc",
            disabled: reply.sending !== undefined,
            busy: reply.sending === key,
            onPress: () => reply.reply(key),
          })),
          replyKeysTestID: `${entryTestId(entry)}-keys`,
          footer: <ReplyNotice entry={entry} context={context} reply={reply} />,
        })}
      />
    </SwipeActions>
  );
}

/** helper 挂在父条目下：缩进的一行，状态点 + 标题 + 时长。 */
function HelperRow({ entry, context }: { entry: InboxEntry; context: RowContext }) {
  const colors = useThemeColors();
  const insets = useListItemInsets();
  const unread = !entry.mark.read;
  const offline = context.computers.get(entry.reference.environmentId)?.offline === true;
  return (
    <Pressable
      testID={entryTestId(entry)}
      accessibilityRole="button"
      accessibilityLabel={[
        "helper " + entry.title,
        unreadLabel(unread),
        STATUS_LABEL[entry.group],
        offline ? "Offline" : "",
      ]
        .filter(Boolean)
        .join(", ")}
      accessibilityState={{ disabled: context.disabled || offline }}
      disabled={context.disabled || offline}
      onPress={() => context.onOpen(entry)}
      style={[styles.helper, { marginLeft: insets.nested, borderLeftColor: colors.line }]}
    >
      <StatusDot status={entry.group} size="sm" />
      <UnreadTitle unread={unread} numberOfLines={1} className="min-w-0 flex-1 text-body">
        {entry.title}
      </UnreadTitle>
      <Text className="shrink text-label text-fg-subtle">
        {offline ? STATUS_LABEL[entry.group] : elapsed(entry.since, context.now)}
      </Text>
    </Pressable>
  );
}

/** 条目在列表里的 key：换 turn 或换问题就换一张卡，卡内回复与提示随之复位。 */
function entryKey(entry: InboxEntry): string {
  return `${JSON.stringify(entry.reference)}:${entry.turn}:${entry.request?.blockedAt ?? ""}`;
}

export function GroupSection({
  section,
  label = STATUS_LABEL[section.group],
  testID = `inbox-group-${section.group}`,
  context,
  initiallyOpen = true,
}: {
  section: InboxSection;
  /** 组名；稍后提醒那一组不按状态分组，单独命名。 */
  label?: string;
  testID?: string;
  context: RowContext;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const colors = useThemeColors();
  return (
    <View testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          section.rows.length === 1 ? `${label}, 1 item` : `${label}, ${section.rows.length} items`
        }
        accessibilityState={{ expanded: open }}
        className="flex-row items-center justify-between pr-5"
        onPress={() => setOpen(!open)}
      >
        <ListSectionHeader label={label} count={section.rows.length} />
        <Icon
          accessible={false}
          name={open ? "chevron-down" : "chevron-forward"}
          size={12}
          color={colors.fgMuted}
        />
      </Pressable>
      {open && <InboxRows rows={section.rows} context={context} />}
    </View>
  );
}

export function InboxRows({ rows, context }: { rows: InboxSection["rows"]; context: RowContext }) {
  return (
    <View>
      {rows.map(({ entry, helpers }) => (
        <View key={entryKey(entry)}>
          <EntryRow entry={entry} helpers={helpers.length} context={context} />
          {helpers.map((helper) => (
            <HelperRow key={entryKey(helper)} entry={helper} context={context} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  dimmed: { opacity: 0.55 },
  helper: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 16,
    borderLeftWidth: 1,
  },
});
