import type {
  InboxEntry,
  InboxMarkAction,
  InboxRequest,
  QuickReplyKey,
} from "@sigo/terminals/contract";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { FONT_FAMILY } from "../platform/theme/fontFamily.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Button, Callout, Icon, SkeletonList, type IconName } from "../ui/index.ts";
import { elapsed } from "./inbox-view.ts";
import { KEY_ROWS, keyGlyph, keyLabel } from "./quick-reply-view.ts";
import { StaleRequestPanel } from "./stale-request.tsx";
import { useQuickReply } from "./use-quick-reply.ts";

// 快速回复（IOSQuickReply）：Inbox 长按等你处理的条目打开。先看终端末尾几行，再按 1–9、⏎、Esc
// 或发一段文本；按键不高亮任何选项。发送即由这台设备接管，电脑核对请求仍有效才送达；过期就转到
// 过期页（IOSStateStale）。下方菜单是无害操作：标记已读、1 小时后提醒、在 Space 中显示、静音。

const THIS_DEVICE = Platform.OS === "ios" ? "这台 iPhone" : "这台手机";

type MenuAction = InboxMarkAction | "space";

function menuItems(entry: InboxEntry) {
  const items: { key: MenuAction; label: string; icon: IconName; warn?: boolean }[] = [];
  if (!entry.mark.read)
    items.push({ key: "read", label: "标记已读", icon: "checkmark-circle-outline" });
  if (entry.mark.snoozedUntil === null)
    items.push({ key: "snooze", label: "1 小时后提醒", icon: "time-outline" });
  items.push({ key: "space", label: "在 Space 中显示", icon: "browsers-outline" });
  items.push(
    entry.mark.muted
      ? { key: "unmute", label: "取消静音", icon: "notifications-outline" }
      : { key: "mute", label: "静音这个终端", icon: "notifications-off-outline", warn: true },
  );
  return items;
}

export function QuickReply({
  service,
  entry,
  request,
  computerName,
  now,
  onClose,
  onOpenTerminal,
  onMark,
  onShowInSpaces,
}: {
  service: URL;
  entry: InboxEntry;
  request: InboxRequest;
  computerName: string;
  now: number;
  onClose: () => void;
  onOpenTerminal: () => void;
  onMark: (action: InboxMarkAction) => void;
  onShowInSpaces: () => void;
}) {
  const colors = useThemeColors();
  const [text, setText] = useState("");
  const reply = useQuickReply(service, entry.reference, request, onClose);
  const { view } = reply;

  function choose(action: MenuAction) {
    onClose();
    if (action === "space") onShowInSpaces();
    else onMark(action);
  }

  function sendText() {
    const value = text.trim();
    if (value) reply.reply({ kind: "text", text: value }, () => setText(""));
  }

  if (view.kind === "stale")
    return (
      <Modal visible animationType="slide" onRequestClose={onClose}>
        <SafeAreaView style={[styles.fill, { backgroundColor: colors.background }]}>
          <StaleRequestPanel
            stale={view.stale}
            message={entry.message}
            askedAt={request.blockedAt}
            computerName={computerName}
            cwd={entry.cwd}
            now={now}
            onOpenTerminal={onOpenTerminal}
            onBack={onClose}
          />
        </SafeAreaView>
      </Modal>
    );

  const disabled = view.kind !== "current" || reply.sending;
  const key = (value: QuickReplyKey) => (
    <Pressable
      key={value}
      testID={`quick-reply-key-${value}`}
      accessibilityRole="button"
      accessibilityLabel={keyLabel(value)}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => reply.reply({ kind: "key", key: value })}
      style={[styles.key, { backgroundColor: colors.fill }, disabled && styles.dim]}
    >
      <Text style={[styles.keyText, { color: colors.foreground }]}>{keyGlyph(value)}</Text>
    </Pressable>
  );

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={[styles.fill, { backgroundColor: colors.scrim }]}>
        <KeyboardAvoidingView behavior="padding" style={styles.fill}>
          {/* 键盘弹起时第一次点按钮就要生效：滚动容器自己接收触摸，点空白处才收键盘或关闭。 */}
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            <View
              accessibilityLabel={`快速回复 ${entry.title}`}
              testID="quick-reply"
              style={[
                styles.card,
                { backgroundColor: colors.card, borderColor: colors.overlayBorder },
              ]}
            >
              <View style={styles.header}>
                <View style={[styles.dot, { backgroundColor: colors.warning }]} />
                <View style={styles.heading}>
                  <Text numberOfLines={1} style={[styles.title, { color: colors.foreground }]}>
                    {entry.title}
                  </Text>
                  <Text style={[styles.meta, { color: colors.text3 }]}>
                    {`${computerName} · 等了 ${elapsed(request.blockedAt, now, "long")}`}
                  </Text>
                </View>
                <Button size="small" variant="secondary" onPress={onOpenTerminal}>
                  完整终端
                </Button>
              </View>
              {view.kind === "loading" && (
                <SkeletonList
                  count={1}
                  accessibilityLabel="正在核对请求"
                  itemClassName="h-[120px] w-full rounded-card"
                  className="px-3"
                />
              )}
              {view.kind === "failed" && (
                <View style={styles.inset}>
                  <Callout
                    tone="destructive"
                    alert
                    action={{ label: "重试", onPress: reply.reload }}
                    testID="quick-reply-failed"
                  >
                    暂时无法连接这台电脑，没有发送任何内容。
                  </Callout>
                </View>
              )}
              {view.kind === "current" && (
                <Text
                  testID="quick-reply-tail"
                  style={[
                    styles.tail,
                    { backgroundColor: colors.background, color: colors.foreground },
                  ]}
                >
                  {view.tail.join("\n") || " "}
                </Text>
              )}
              <View accessibilityRole="toolbar" accessibilityLabel="发送按键" style={styles.keys}>
                {KEY_ROWS.map((row) => (
                  <View key={row.join()} style={styles.keyRow}>
                    {row.map(key)}
                  </View>
                ))}
              </View>
              <View style={[styles.compose, { backgroundColor: colors.fill }]}>
                <TextInput
                  testID="quick-reply-text"
                  accessibilityLabel="回复"
                  placeholder="或者写一句回复…"
                  placeholderTextColor={colors.text3}
                  style={[styles.input, { color: colors.foreground }]}
                  value={text}
                  onChangeText={setText}
                  editable={!reply.sending}
                  returnKeyType="send"
                  onSubmitEditing={sendText}
                  maxLength={1000}
                />
                {/* 画板是实底强调色圆（不是玻璃），用普通按钮。 */}
                <Pressable
                  testID="quick-reply-send"
                  accessibilityRole="button"
                  accessibilityLabel="发送"
                  accessibilityState={{ disabled: disabled || !text.trim() }}
                  disabled={disabled || !text.trim()}
                  onPress={sendText}
                  style={[
                    styles.send,
                    { backgroundColor: colors.primary },
                    (disabled || !text.trim()) && styles.dim,
                  ]}
                >
                  <Icon
                    accessible={false}
                    name="arrow-up"
                    size={18}
                    color={colors.primaryForeground}
                  />
                </Pressable>
              </View>
              {reply.unconfirmed && (
                <View style={styles.inset}>
                  <Callout tone="warning" alert testID="quick-reply-unconfirmed">
                    没能确认是否送达。请打开完整终端核对，再决定要不要重发。
                  </Callout>
                </View>
              )}
              <Text style={[styles.note, { color: colors.text3 }]}>
                {`按下即由${THIS_DEVICE}接管并送达。${computerName} 上会显示是谁回复的。`}
              </Text>
            </View>
            <View
              accessibilityLabel="更多操作"
              style={[
                styles.menu,
                { backgroundColor: colors.float, borderColor: colors.overlayBorder },
              ]}
            >
              {menuItems(entry).map((item, index, items) => (
                <Pressable
                  key={item.key}
                  testID={`quick-reply-menu-${item.key}`}
                  accessibilityRole="button"
                  onPress={() => choose(item.key)}
                  style={[
                    styles.menuRow,
                    index < items.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.menuText,
                      { color: item.warn ? colors.warning : colors.foreground },
                    ]}
                  >
                    {item.label}
                  </Text>
                  <Icon
                    accessible={false}
                    name={item.icon}
                    size={18}
                    color={item.warn ? colors.warning : colors.foreground}
                  />
                </Pressable>
              ))}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭快速回复"
              testID="quick-reply-close"
              style={styles.fill}
              onPress={onClose}
            />
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scroll: { flexGrow: 1, paddingTop: 36, paddingHorizontal: 12, paddingBottom: 24, gap: 12 },
  card: { borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  header: { flexDirection: "row", alignItems: "center", gap: 10, padding: 16, paddingBottom: 10 },
  dot: { width: 8, height: 8, borderRadius: 999 },
  heading: { flex: 1, minWidth: 0 },
  title: { fontSize: 17, lineHeight: 22, fontWeight: "600" },
  meta: { fontSize: 13, lineHeight: 17 },
  inset: { paddingHorizontal: 12 },
  tail: {
    marginHorizontal: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    overflow: "hidden",
    fontFamily: FONT_FAMILY.mono[400],
    fontSize: 12,
    lineHeight: 18,
  },
  keys: { gap: 8, paddingTop: 12, paddingHorizontal: 12 },
  keyRow: { flexDirection: "row", gap: 6 },
  key: { flex: 1, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  keyText: { fontFamily: FONT_FAMILY.mono[500], fontSize: 15 },
  dim: { opacity: 0.5 },
  compose: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 46,
    marginTop: 10,
    marginHorizontal: 12,
    paddingLeft: 14,
    paddingRight: 4,
    borderRadius: 23,
  },
  send: {
    width: 38,
    height: 38,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  input: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: 8 },
  note: { marginTop: 8, marginHorizontal: 16, marginBottom: 14, fontSize: 12, lineHeight: 17 },
  menu: { width: 250, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  menuRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
  },
  menuText: { flex: 1, fontSize: 17 },
});
