import type {
  InboxEntry,
  InboxGroup,
  InboxMarkAction,
  InboxSection,
} from "@sigo/terminals/contract";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { ThemePalette } from "../platform/theme/palette.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Icon, SwipeActions, Tag, type SwipeAction } from "../ui/index.ts";
import { elapsed, entryMeta, kindLabel, tileLetter } from "./inbox-view.ts";

// Inbox 的分组与行：iOS 按 IOSInbox 画板（组名 + 计数、方块字母、标题后的状态点和时长、问题两行、
// 说明行），Android 按 AndroidInbox 画板（Material 3：组名 · 计数用强调色、圆形字母、说明行前的状态点）。
// 四色来自 design-tokens：等你处理 warning（琥珀）、进行中 working（唯一的蓝）、已完成 success、空闲 text-3。
// 未读与否来自环境侧的 Inbox 标记（`entry.mark`）。左滑只放无害操作：已读、1 小时后（只对等你处理）；
// 读屏用户经同名的无障碍动作做同样的事。

const ANDROID = Platform.OS === "android";

export const GROUPS: Record<InboxGroup, { label: string; color: keyof ThemePalette }> = {
  attention: { label: "等你处理", color: "warning" },
  active: { label: "进行中", color: "working" },
  done: { label: "已完成", color: "success" },
  idle: { label: "空闲", color: "text3" },
};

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
  const colors = useThemeColors();
  const computer = context.computers.get(entry.reference.environmentId);
  const unread = !entry.mark.read;
  const kind = kindLabel(entry);
  const ask = entry.group === "attention" ? entry.message : null;
  const meta = entryMeta(entry, helpers, computer);
  const time = elapsed(entry.since, context.now, ANDROID ? "long" : "short");
  const dot = <View style={[styles.dot, { backgroundColor: colors[GROUPS[entry.group].color] }]} />;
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
      <Pressable
        testID={entryTestId(entry)}
        accessibilityRole="button"
        accessibilityLabel={[
          entry.title,
          unread ? "未读" : "",
          entry.mark.muted ? "已静音" : "",
          GROUPS[entry.group].label,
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
        style={[
          ANDROID ? styles.androidRow : styles.iosRow,
          { backgroundColor: colors.background },
          offline && styles.offline,
        ]}
      >
        <View
          style={[ANDROID ? styles.androidTile : styles.iosTile, { backgroundColor: colors.fill }]}
        >
          <Text style={[styles.tileText, { color: colors.foreground }]}>{tileLetter(entry)}</Text>
        </View>
        <View
          style={[styles.body, !ANDROID && [styles.iosBody, { borderBottomColor: colors.border }]]}
        >
          <View style={styles.titleLine}>
            <Text
              numberOfLines={1}
              style={[
                ANDROID ? styles.androidTitle : styles.iosTitle,
                unread
                  ? { fontWeight: "700", color: colors.foreground }
                  : { fontWeight: "400", color: colors.mutedForeground },
              ]}
            >
              {entry.title}
            </Text>
            {!ANDROID && dot}
            {time !== "" && (
              <Text
                style={[ANDROID ? styles.androidTime : styles.iosTime, { color: colors.text3 }]}
              >
                {time}
              </Text>
            )}
          </View>
          {ask && (
            <Text
              numberOfLines={2}
              style={[
                ANDROID ? styles.androidAsk : styles.iosAsk,
                { color: ANDROID ? colors.mutedForeground : colors.foreground },
              ]}
            >
              {ask}
            </Text>
          )}
          <View style={styles.metaLine}>
            {ANDROID && dot}
            {kind && <Tag tone={entry.state === "error" ? "destructive" : "warning"}>{kind}</Tag>}
            <Text numberOfLines={1} style={[styles.meta, { color: colors.text3 }]}>
              {meta}
            </Text>
          </View>
        </View>
      </Pressable>
    </SwipeActions>
  );
}

/** helper 挂在父条目下：缩进的一行，状态点 + 标题 + 时长。 */
function HelperRow({ entry, context }: { entry: InboxEntry; context: RowContext }) {
  const colors = useThemeColors();
  const unread = !entry.mark.read;
  const offline = context.computers.get(entry.reference.environmentId)?.offline === true;
  return (
    <Pressable
      testID={entryTestId(entry)}
      accessibilityRole="button"
      accessibilityLabel={`helper ${entry.title}，${unread ? "未读，" : ""}${GROUPS[entry.group].label}`}
      accessibilityState={{ disabled: context.disabled || offline }}
      disabled={context.disabled || offline}
      onPress={() => context.onOpen(entry)}
      style={[styles.helper, { borderLeftColor: colors.border }, offline && styles.offline]}
    >
      <View style={[styles.smallDot, { backgroundColor: colors[GROUPS[entry.group].color] }]} />
      <Text
        numberOfLines={1}
        style={[
          styles.helperTitle,
          unread
            ? { fontWeight: "700", color: colors.foreground }
            : { color: colors.mutedForeground },
        ]}
      >
        {entry.title}
      </Text>
      <Text style={[styles.meta, { color: colors.text3 }]}>
        {elapsed(entry.since, context.now, ANDROID ? "long" : "short")}
      </Text>
    </Pressable>
  );
}

export function GroupSection({
  section,
  label = GROUPS[section.group].label,
  testID = `inbox-group-${section.group}`,
  context,
}: {
  section: InboxSection;
  /** 组名；稍后提醒那一组不按状态分组，单独命名。 */
  label?: string;
  testID?: string;
  context: RowContext;
}) {
  const colors = useThemeColors();
  return (
    <View accessibilityLabel={`${label} ${section.rows.length} 项`} testID={testID}>
      {ANDROID ? (
        <Text accessibilityRole="header" style={[styles.androidGroup, { color: colors.primary }]}>
          {`${label} · ${section.rows.length}`}
        </Text>
      ) : (
        <View style={styles.iosGroup}>
          <Text
            accessibilityRole="header"
            style={[styles.iosGroupLabel, { color: colors.foreground }]}
          >
            {label}
          </Text>
          <Text style={[styles.iosGroupCount, { color: colors.text3 }]}>{section.rows.length}</Text>
        </View>
      )}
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
  return (
    <Pressable
      testID="inbox-folded"
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={styles.folded}
    >
      <Text style={[styles.foldedText, { color: colors.mutedForeground }]}>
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
  iosRow: { flexDirection: "row", gap: 12, paddingLeft: 20 },
  androidRow: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  offline: { opacity: 0.55 },
  iosTile: {
    width: 36,
    height: 36,
    marginTop: 12,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  androidTile: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  tileText: { fontSize: 16, fontWeight: "600" },
  body: { flex: 1, minWidth: 0, gap: 2 },
  iosBody: {
    gap: 1,
    paddingVertical: 10,
    paddingRight: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  iosTitle: { flex: 1, minWidth: 0, fontSize: 17, lineHeight: 22 },
  androidTitle: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 24 },
  iosTime: { fontSize: 15 },
  androidTime: { fontSize: 12 },
  dot: { width: 8, height: 8, borderRadius: 999 },
  smallDot: { width: 6, height: 6, borderRadius: 999 },
  iosAsk: { fontSize: 15, lineHeight: 20 },
  androidAsk: { fontSize: 14, lineHeight: 20 },
  metaLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  meta: { flexShrink: 1, fontSize: 13, lineHeight: 18 },
  helper: {
    marginLeft: ANDROID ? 36 : 38,
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 16,
    borderLeftWidth: 1,
  },
  helperTitle: { flex: 1, minWidth: 0, fontSize: 14 },
  iosGroup: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
    paddingTop: 14,
    paddingHorizontal: 20,
    paddingBottom: 4,
  },
  iosGroupLabel: { fontSize: 15, fontWeight: "600" },
  iosGroupCount: { fontSize: 15 },
  androidGroup: {
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: 4,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
  },
  folded: {
    minHeight: 44,
    marginTop: 6,
    marginLeft: ANDROID ? 16 : 64,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  foldedText: { fontSize: 15 },
});
