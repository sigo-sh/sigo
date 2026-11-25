import type { StaleRequest } from "@sigo/terminals/contract";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { FONT_FAMILY } from "../platform/theme/fontFamily.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Button, GlassIconButton, Icon } from "../ui/index.ts";
import { GROUPS } from "./inbox-rows.tsx";
import { folderName } from "./inbox-view.ts";
import { agentNow, ago, describeInput, handlerName, staleCopy } from "./quick-reply-view.ts";

/**
 * 过期提醒（IOSStateStale）：请求已被答复、替代或终端已结束时不再提供回复。能对上 Sigo 的接管记录时
 * 写「已答复 · 设备 · 时间」，对不上时写「已在别处处理」；底部给出 agent 现在的状态。
 */
export function StaleRequestPanel({
  stale,
  message,
  askedAt,
  computerName,
  cwd,
  now,
  onOpenTerminal,
  onBack,
}: {
  stale: StaleRequest;
  /** 当时的提醒内容（问题文本）。 */
  message: string | null;
  askedAt: number;
  computerName: string;
  cwd: string | null;
  now: number;
  onOpenTerminal: () => void;
  onBack: () => void;
}) {
  const colors = useThemeColors();
  const { handler } = stale;
  const where = handler ? handlerName(handler.holder, computerName) : null;
  const copy = staleCopy(stale, where);
  const agent = agentNow(stale.agent);
  const muted = { color: colors.text3 };
  return (
    <View style={[styles.root, { backgroundColor: colors.background }]} testID="stale-request">
      <View style={styles.bar}>
        <GlassIconButton name="chevron-back" accessibilityLabel="返回 Inbox" onPress={onBack} />
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.hero}>
          <View style={[styles.badge, { backgroundColor: colors.fill }]}>
            <Icon accessible={false} name="checkmark-circle" size={34} color={colors.success} />
          </View>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>
            {copy.title}
          </Text>
          <Text style={[styles.body, { color: colors.mutedForeground }]}>{copy.body}</Text>
        </View>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.section}>
            <Text style={[styles.label, muted]}>{`提醒内容 · ${ago(askedAt, now)}`}</Text>
            <Text style={[styles.text, { color: colors.foreground }]}>
              {message?.trim() || "等你处理"}
            </Text>
          </View>
          <View style={[styles.section, styles.rule, { borderTopColor: colors.border }]}>
            <Text style={[styles.label, muted]} testID="stale-handler">
              {handler ? `已答复 · ${where} · ${ago(handler.at, now)}` : "已在别处处理"}
            </Text>
            {handler && (
              <Text style={[styles.mono, { color: colors.foreground }]}>
                {describeInput(handler.input)}
              </Text>
            )}
          </View>
          <View
            style={[styles.section, styles.agent, styles.rule, { borderTopColor: colors.border }]}
          >
            <View
              style={[
                styles.dot,
                agent.group
                  ? { backgroundColor: colors[GROUPS[agent.group].color] }
                  : { borderWidth: 1.5, borderColor: colors.text3 },
              ]}
            />
            <Text style={[styles.text, styles.grow, { color: colors.foreground }]}>
              {agent.text}
            </Text>
            <Text style={[styles.label, styles.where, muted]} numberOfLines={1}>
              {[folderName(cwd), computerName].filter(Boolean).join(" · ")}
            </Text>
          </View>
        </View>
      </ScrollView>
      <View style={styles.actions}>
        {copy.canOpen && (
          <Button full onPress={onOpenTerminal} testID="stale-open-terminal">
            打开终端看最新画面
          </Button>
        )}
        <Button full variant="secondary" onPress={onBack} testID="stale-back">
          回到 Inbox
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  bar: { height: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 16 },
  scroll: { paddingBottom: 24 },
  hero: { alignItems: "center", gap: 14, paddingTop: 40, paddingHorizontal: 28, paddingBottom: 28 },
  badge: {
    width: 64,
    height: 64,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 24, lineHeight: 30, fontWeight: "700", textAlign: "center" },
  body: { fontSize: 15, lineHeight: 21, textAlign: "center" },
  card: { marginHorizontal: 16, borderRadius: 22, overflow: "hidden" },
  section: { paddingHorizontal: 16, paddingVertical: 14, gap: 4 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth },
  agent: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { fontSize: 13, lineHeight: 18 },
  text: { fontSize: 15, lineHeight: 21 },
  mono: { fontFamily: FONT_FAMILY.mono[400], fontSize: 14, lineHeight: 20 },
  grow: { flexGrow: 1, flexShrink: 0 },
  where: { flexShrink: 1, textAlign: "right" },
  dot: { width: 8, height: 8, borderRadius: 999 },
  actions: { gap: 8, paddingHorizontal: 16, paddingBottom: 34 },
});
