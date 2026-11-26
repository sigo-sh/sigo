import type { Handoff } from "@sigo/terminals/contract";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Icon } from "../ui/index.ts";

// Inbox 顶部的接力卡片：iOS 按 IOSInbox 画板（电脑图标方块、「刚离开 某电脑」「接着看 某终端」、右侧「打开」胶囊），
// Android 按 AndroidInbox 画板（没有图标方块）。整张卡片是一个按钮，点按打开同一终端；
// 打开后那台电脑清掉接力，卡片随 Inbox 流消失。

const ANDROID = Platform.OS === "android";

export function HandoffCard({
  handoff,
  computerName,
  disabled,
  onOpen,
}: {
  handoff: Handoff;
  computerName: string;
  disabled: boolean;
  onOpen: () => void;
}) {
  const colors = useThemeColors();
  const left = `刚离开 ${computerName}`;
  const next = `接着看 ${handoff.title}`;
  return (
    <Pressable
      testID="inbox-handoff"
      accessibilityRole="button"
      accessibilityLabel={`${left}，${next}，打开`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onOpen}
      style={[ANDROID ? styles.androidCard : styles.iosCard, { backgroundColor: colors.cardPlain }]}
    >
      {!ANDROID && (
        <View style={[styles.tile, { backgroundColor: colors.primaryDim }]}>
          <Icon name="laptop-outline" size={18} color={colors.primary} />
        </View>
      )}
      <View style={styles.body}>
        <Text
          numberOfLines={1}
          className={`text-label ${ANDROID ? "text-text-3" : "text-muted-foreground"}`}
        >
          {left}
        </Text>
        <Text
          numberOfLines={1}
          className={`text-callout text-foreground ${ANDROID ? "font-medium" : "font-semibold"}`}
        >
          {next}
        </Text>
      </View>
      <View
        style={[ANDROID ? styles.androidOpen : styles.iosOpen, { backgroundColor: colors.primary }]}
      >
        <Text
          className={`text-body text-primary-foreground ${ANDROID ? "font-medium" : "font-semibold"}`}
        >
          打开
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  iosCard: {
    marginTop: 8,
    marginHorizontal: 16,
    marginBottom: 2,
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingLeft: 14,
    paddingRight: 8,
    borderRadius: 20,
  },
  androidCard: {
    marginVertical: 4,
    marginHorizontal: 16,
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingLeft: 16,
    paddingRight: 8,
    borderRadius: 16,
  },
  tile: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flex: 1, minWidth: 0 },
  iosOpen: { height: 34, justifyContent: "center", paddingHorizontal: 14, borderRadius: 999 },
  androidOpen: { height: 40, justifyContent: "center", paddingHorizontal: 20, borderRadius: 999 },
});
