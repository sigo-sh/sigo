import {
  sameTerminalReference,
  type InboxEntry,
  type InboxMarkAction,
  type InboxSection,
  type TerminalReference,
} from "@sigo/terminals/contract";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useMobilePlatform } from "../platform/theme/themeState.ts";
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
// 行骨架、组名、缩进归组件库 ListSectionHeader / SummaryCard，页面不按平台选样式，只按平台选时长的
// 文案写法（useMobilePlatform()）。

/** 时长写法是文案而非样式：Android 画板写「12 分钟」，iOS 画板写「12m」。 */
function useTimeStyle(): "long" | "short" {
  return useMobilePlatform() === "android" ? "long" : "short";
}

export interface RowContext {
  service: URL;
  computers: ReadonlyMap<string, { name: string; offline: boolean }>;
  now: number;
  disabled: boolean;
  /** 宽窗口侧栏里高亮的终端（右栏正在看的那个），卡底用 accent 淡底（线 D Q3）。 */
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
      label: "已读",
      icon: "checkmark",
      tone: "neutral",
      onPress: () => context.onMark(entry, "read"),
    });
  if (entry.group === "attention" && entry.mark.snoozedUntil === null)
    actions.push({
      key: "snooze",
      label: "1 小时后",
      icon: "time-outline",
      tone: "primary",
      onPress: () => context.onMark(entry, "snooze"),
    });
  return actions;
}

function entryTestId(entry: InboxEntry) {
  return `inbox-entry-${entry.reference.environmentId}-${entry.reference.address}`;
}

/** 卡内回复键：在正文跳转区之外，点键不会触发整卡导航；高度按平台触控目标取 44 / 48。 */
function ReplyKeys({
  entry,
  context,
  reply,
}: {
  entry: InboxEntry;
  context: RowContext;
  reply: ReturnType<typeof useCardReply>;
}) {
  const colors = useThemeColors();
  const platform = useMobilePlatform();
  const disabled = context.disabled || reply.sending !== undefined;
  return (
    <View
      accessibilityRole="toolbar"
      accessibilityLabel="回复按键"
      style={styles.keys}
      testID={`${entryTestId(entry)}-keys`}
    >
      {CARD_REPLY_KEYS.map((key) => {
        const busy = reply.sending === key;
        return (
          <Pressable
            key={key}
            testID={`${entryTestId(entry)}-key-${key}`}
            accessibilityRole="button"
            accessibilityLabel={cardKeyLabel(key)}
            accessibilityState={{ disabled, busy }}
            disabled={disabled}
            onPress={() => reply.reply(key)}
            style={[
              styles.key,
              { backgroundColor: colors.fillKey },
              platform === "android" ? styles.keyAndroid : styles.keyIos,
              disabled && styles.dimmed,
            ]}
          >
            <Text className="text-body text-fg font-mono-medium">{keyGlyph(key)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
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
    const next = action("打开终端", () => context.onOpenTerminal(entry));
    return (
      <Callout
        tone="accent"
        alert
        testID={`${entryTestId(entry)}-sent`}
        {...(next && { action: next })}
      >
        已发送，等待终端更新。
      </Callout>
    );
  }
  if (reply.state.kind === "stale") {
    const next = action("看详情", () => context.onQuickReply(entry));
    return (
      <Callout
        tone="warning"
        alert
        testID={`${entryTestId(entry)}-stale`}
        {...(next && { action: next })}
      >
        {`${staleCopy(reply.state.stale, null).title}，没有发送回复。`}
      </Callout>
    );
  }
  if (reply.state.kind === "failed") {
    return (
      <Callout tone="destructive" alert testID={`${entryTestId(entry)}-failed`}>
        暂时无法连接这台电脑，没有发送任何内容。
      </Callout>
    );
  }
  if (reply.state.kind === "refused") {
    // 401 / 撤权是确定没发送：不能提示「可能已送达」，直接说明访问已失效并给回 Spaces 的出口。
    const next = action("回到 Spaces", () => context.onShowInSpaces(entry));
    return (
      <Callout
        tone="destructive"
        alert
        testID={`${entryTestId(entry)}-refused`}
        {...(next && { action: next })}
      >
        未发送：访问已失效。请回到 Spaces 重新打开这台电脑。
      </Callout>
    );
  }
  const next = action("打开终端", () => context.onOpenTerminal(entry));
  return (
    <Callout
      tone="warning"
      alert
      testID={`${entryTestId(entry)}-unconfirmed`}
      {...(next && { action: next })}
    >
      没能确认是否送达。请打开终端核对，再决定要不要重发。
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
  const timeStyle = useTimeStyle();
  const computer = context.computers.get(entry.reference.environmentId);
  const unread = !entry.mark.read;
  const kind = kindLabel(entry);
  const ask = entry.group === "attention" ? entry.message : null;
  const offline = computer?.offline === true;
  const details = entryMeta(entry, helpers, computer);
  const meta = offline ? `${STATUS_LABEL[entry.group]} · ${details}` : details;
  const time = offline ? "" : elapsed(entry.since, context.now, timeStyle);
  const selected =
    context.selected !== undefined && sameTerminalReference(context.selected, entry.reference);
  const actions = offline || context.disabled ? [] : markActions(entry, context);
  const canReply =
    entry.state === "blocked" && entry.request !== null && !offline && !context.disabled;
  const reply = useCardReply(context.service, entry, {
    connectionToken: () => context.connectionToken(entry.reference),
  });
  const a11yActions = [
    ...(canReply ? [{ name: "reply", label: "快速回复" }] : []),
    ...actions.map(({ key, label }) => ({ name: key, label })),
  ];
  return (
    <SwipeActions actions={actions} testID={`${entryTestId(entry)}-swipe`}>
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
        disabled={context.disabled || offline}
        testID={entryTestId(entry)}
        accessibilityLabel={[
          entry.title,
          unreadLabel(unread),
          entry.mark.muted ? "已静音" : "",
          offline ? "" : STATUS_LABEL[entry.group],
          kind ?? "",
          ask ?? "",
          meta,
        ]
          .filter(Boolean)
          .join("，")}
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
          footer: (
            <View style={styles.reply}>
              <ReplyKeys entry={entry} context={context} reply={reply} />
              <ReplyNotice entry={entry} context={context} reply={reply} />
            </View>
          ),
        })}
      />
    </SwipeActions>
  );
}

/** helper 挂在父条目下：缩进的一行，状态点 + 标题 + 时长。 */
function HelperRow({ entry, context }: { entry: InboxEntry; context: RowContext }) {
  const colors = useThemeColors();
  const timeStyle = useTimeStyle();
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
        offline ? "离线" : "",
      ]
        .filter(Boolean)
        .join("，")}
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
        {offline ? STATUS_LABEL[entry.group] : elapsed(entry.since, context.now, timeStyle)}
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
}: {
  section: InboxSection;
  /** 组名；稍后提醒那一组不按状态分组，单独命名。 */
  label?: string;
  testID?: string;
  context: RowContext;
}) {
  return (
    <View accessibilityLabel={`${label} ${section.rows.length} 项`} testID={testID}>
      <ListSectionHeader label={label} count={section.rows.length} />
      <InboxRows rows={section.rows} context={context} />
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

/** 「已完成 N · 空闲 N」默认收成一行，点开展开两组；有稍后提醒中的条目时一并收在这里。 */
export function FoldedRow({
  done,
  idle,
  snoozed,
  open,
  onToggle,
}: {
  done: number;
  idle: number;
  snoozed: number;
  open: boolean;
  onToggle: () => void;
}) {
  const colors = useThemeColors();
  const insets = useListItemInsets();
  return (
    <Pressable
      testID="inbox-folded"
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={[styles.folded, { marginLeft: insets.footer }]}
    >
      <Text className="text-body text-fg-muted">
        {`已完成 ${done} · 空闲 ${idle}${snoozed ? ` · 稍后提醒 ${snoozed}` : ""}`}
      </Text>
      <Icon
        accessible={false}
        name={open ? "chevron-up" : "chevron-down"}
        size={12}
        color={colors.fgMuted}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dimmed: { opacity: 0.55 },
  reply: { gap: 8 },
  helper: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 16,
    borderLeftWidth: 1,
  },
  keys: { flexDirection: "row", gap: 8 },
  key: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  keyIos: { height: 44 },
  keyAndroid: { height: 48 },
  folded: {
    minHeight: 44,
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
});
