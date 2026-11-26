import type { InboxEntry, InboxMarkAction, InboxSection } from "@sigo/terminals/contract";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useMobilePlatform } from "../platform/theme/themeState.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import {
  Icon,
  ListItem,
  ListSectionHeader,
  SpaceTile,
  spaceTileTone,
  STATUS_LABEL,
  StatusDot,
  SwipeActions,
  Tag,
  UnreadTitle,
  unreadLabel,
  useListItemInsets,
  type SwipeAction,
} from "../ui/index.ts";
import { elapsed, entryMeta, kindLabel, tileLetter, tileName } from "./inbox-view.ts";

// Inbox 的分组与行：iOS 按 IOSInbox 画板（组名 + 计数、方块字母、标题后的状态点和时长、问题两行、
// 说明行），Android 按 AndroidInbox 画板（Material 3：组名 · 计数用强调色、圆形字母、说明行前的状态点）。
// 状态点与组名来自组件库 StatusBadge（design-tokens 的 status-* 槽），未读字重与颜色来自 UnreadTitle。
// 未读与否来自环境侧的 Inbox 标记（`entry.mark`）。左滑只放无害操作：已读、1 小时后（只对等你处理）；
// 读屏用户经同名的无障碍动作做同样的事。
// 行骨架、组名、缩进的平台样式归组件库 ListItem / ListSectionHeader；这里只按画板摆内容（状态点位置、时长写法）。
// 平台分支和组件库一样经 ThemeProvider 的 useMobilePlatform() 取，不在模块级读 Platform.OS。

function useAndroid(): boolean {
  return useMobilePlatform() === "android";
}

export interface RowContext {
  computers: ReadonlyMap<string, { name: string; offline: boolean }>;
  now: number;
  disabled: boolean;
  onOpen: (entry: InboxEntry) => void;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
  /** 长按等你处理的请求：打开快速回复。 */
  onQuickReply: (entry: InboxEntry) => void;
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

function EntryRow({
  entry,
  helpers,
  context,
}: {
  entry: InboxEntry;
  helpers: number;
  context: RowContext;
}) {
  const android = useAndroid();
  const computer = context.computers.get(entry.reference.environmentId);
  const unread = !entry.mark.read;
  const kind = kindLabel(entry);
  const ask = entry.group === "attention" ? entry.message : null;
  const meta = entryMeta(entry, helpers, computer);
  const time = elapsed(entry.since, context.now, android ? "long" : "short");
  const dot = <StatusDot status={entry.group} />;
  const offline = computer?.offline === true;
  const actions = offline || context.disabled ? [] : markActions(entry, context);
  const canReply =
    entry.state === "blocked" && entry.request !== null && !offline && !context.disabled;
  const a11yActions = [
    ...(canReply ? [{ name: "reply", label: "快速回复" }] : []),
    ...actions.map(({ key, label }) => ({ name: key, label })),
  ];
  return (
    <SwipeActions actions={actions} testID={`${entryTestId(entry)}-swipe`}>
      <ListItem
        leading={<SpaceTile letter={tileLetter(entry)} tone={spaceTileTone(tileName(entry))} />}
        dimmed={offline}
        testID={entryTestId(entry)}
        accessibilityRole="button"
        accessibilityLabel={[
          entry.title,
          unreadLabel(unread),
          entry.mark.muted ? "已静音" : "",
          STATUS_LABEL[entry.group],
          kind ?? "",
          ask ?? "",
          meta,
        ]
          .filter(Boolean)
          .join("，")}
        accessibilityState={{ disabled: context.disabled || offline }}
        accessibilityActions={a11yActions}
        onAccessibilityAction={({ nativeEvent }) =>
          nativeEvent.actionName === "reply"
            ? context.onQuickReply(entry)
            : actions.find(({ key }) => key === nativeEvent.actionName)?.onPress()
        }
        disabled={context.disabled || offline}
        onPress={() => context.onOpen(entry)}
        {...(canReply && { onLongPress: () => context.onQuickReply(entry) })}
      >
        <View style={styles.line}>
          <UnreadTitle unread={unread} numberOfLines={1} className="min-w-0 flex-1 text-title">
            {entry.title}
          </UnreadTitle>
          {!android && dot}
          {time !== "" && (
            <Text className={`${android ? "text-label" : "text-body"} text-text-3`}>{time}</Text>
          )}
        </View>
        {ask && (
          <Text
            numberOfLines={2}
            className={`text-body ${android ? "text-muted-foreground" : "text-foreground"}`}
          >
            {ask}
          </Text>
        )}
        <View style={styles.line}>
          {android && dot}
          {kind && <Tag tone={entry.state === "error" ? "destructive" : "warning"}>{kind}</Tag>}
          <Text numberOfLines={1} className="shrink text-label text-text-3">
            {meta}
          </Text>
        </View>
      </ListItem>
    </SwipeActions>
  );
}

/** helper 挂在父条目下：缩进的一行，状态点 + 标题 + 时长。 */
function HelperRow({ entry, context }: { entry: InboxEntry; context: RowContext }) {
  const colors = useThemeColors();
  const android = useAndroid();
  const insets = useListItemInsets();
  const unread = !entry.mark.read;
  const offline = context.computers.get(entry.reference.environmentId)?.offline === true;
  return (
    <Pressable
      testID={entryTestId(entry)}
      accessibilityRole="button"
      accessibilityLabel={["helper " + entry.title, unreadLabel(unread), STATUS_LABEL[entry.group]]
        .filter(Boolean)
        .join("，")}
      accessibilityState={{ disabled: context.disabled || offline }}
      disabled={context.disabled || offline}
      onPress={() => context.onOpen(entry)}
      style={[
        styles.helper,
        { marginLeft: insets.nested, borderLeftColor: colors.border },
        offline && styles.offline,
      ]}
    >
      <StatusDot status={entry.group} size="sm" />
      <UnreadTitle unread={unread} numberOfLines={1} className="min-w-0 flex-1 text-body">
        {entry.title}
      </UnreadTitle>
      <Text className="shrink text-label text-text-3">
        {elapsed(entry.since, context.now, android ? "long" : "short")}
      </Text>
    </Pressable>
  );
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
      {section.rows.map(({ entry, helpers }) => (
        <View key={JSON.stringify(entry.reference)}>
          <EntryRow entry={entry} helpers={helpers.length} context={context} />
          {helpers.map((helper) => (
            <HelperRow key={JSON.stringify(helper.reference)} entry={helper} context={context} />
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
      <Text className="text-body text-muted-foreground">
        {`已完成 ${done} · 空闲 ${idle}${snoozed ? ` · 稍后提醒 ${snoozed}` : ""}`}
      </Text>
      <Icon
        accessible={false}
        name={open ? "chevron-up" : "chevron-down"}
        size={12}
        color={colors.mutedForeground}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  offline: { opacity: 0.55 },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  helper: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 16,
    borderLeftWidth: 1,
  },
  folded: {
    minHeight: 44,
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
});
