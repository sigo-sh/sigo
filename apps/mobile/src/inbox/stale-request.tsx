import type { StaleRequest } from "@sigo/terminals/contract";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Button, GlassIconButton, Icon, statusColor } from "../ui/index.ts";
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
  return (
    <View style={[styles.root, { backgroundColor: colors.background }]} testID="stale-request">
      <View style={styles.bar}>
        <GlassIconButton name="chevron-back" accessibilityLabel="返回 Inbox" onPress={onBack} />
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.hero}>
          <View style={[styles.badge, { backgroundColor: colors.statusDoneDim }]}>
            <Icon accessible={false} name="checkmark-circle" size={34} color={colors.statusDone} />
          </View>
          <Text
            accessibilityRole="header"
            className="text-center text-headline font-bold text-foreground"
          >
            {copy.title}
          </Text>
          <Text className="text-center text-body text-muted-foreground">{copy.body}</Text>
        </View>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.section}>
            <Text className="text-label text-text-3">{`提醒内容 · ${ago(askedAt, now)}`}</Text>
            <Text className="text-body text-foreground">{message?.trim() || "等你处理"}</Text>
          </View>
          <View style={[styles.section, styles.rule, { borderTopColor: colors.border }]}>
            <Text className="text-label text-text-3" testID="stale-handler">
              {handler ? `已答复 · ${where} · ${ago(handler.at, now)}` : "已在别处处理"}
            </Text>
            {handler && (
              <Text className="font-mono text-body text-foreground">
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
                  ? { backgroundColor: colors[statusColor(agent.group)] }
                  : { borderWidth: 1.5, borderColor: colors.text3 },
              ]}
            />
            <Text style={styles.grow} className="text-body text-foreground">
              {agent.text}
            </Text>
            <Text style={styles.where} className="text-label text-text-3" numberOfLines={1}>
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
  card: { marginHorizontal: 16, borderRadius: 22, overflow: "hidden" },
  section: { paddingHorizontal: 16, paddingVertical: 14, gap: 4 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth },
  agent: { flexDirection: "row", alignItems: "center", gap: 8 },
  grow: { flexGrow: 1, flexShrink: 0 },
  where: { flexShrink: 1, textAlign: "right" },
  dot: { width: 8, height: 8, borderRadius: 999 },
  actions: { gap: 8, paddingHorizontal: 16, paddingBottom: 34 },
});
