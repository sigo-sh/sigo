import type { TerminalReference } from "@sigo/terminals/contract";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useComputers } from "./account/use-computers.ts";
import { InboxScreen, type InboxVerification } from "./inbox/inbox-screen.tsx";
import { accountInboxView } from "./inbox/inbox-view.ts";
import { useAccountInbox } from "./inbox/use-account-inbox.ts";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { GlassBackdrop, Icon, type IconName } from "./ui/index.ts";

// 登录后的首页：手机屏幕放不下桌面的侧栏，用 Inbox / Spaces 底部标签，名字与桌面一致（设计决策）。
// iOS 是悬浮玻璃胶囊（IOSInbox），Android 是 Material 3 底部导航栏（AndroidInbox）。

export type HomeTab = "inbox" | "spaces";

const TABS: { tab: HomeTab; label: string; icon: IconName }[] = [
  { tab: "inbox", label: "Inbox", icon: "file-tray-outline" },
  { tab: "spaces", label: "Spaces", icon: "browsers-outline" },
];

const ANDROID = Platform.OS === "android";

export function HomeTabs({
  service,
  active,
  tab,
  onTab,
  verification,
  spaces,
  openTerminal,
  showInSpaces,
  onExpired,
}: {
  service: URL;
  /** App 在前台：后台时停掉所有 Inbox 流。 */
  active: boolean;
  tab: HomeTab;
  onTab: (tab: HomeTab) => void;
  /** 点按推送带来的请求，进 Inbox 后先核对。 */
  verification: InboxVerification | undefined;
  spaces: ReactNode;
  openTerminal: (reference: TerminalReference) => void;
  /** 切到 Spaces 并打开这台电脑。 */
  showInSpaces: (computer: { id: string; name: string }) => void;
  onExpired: () => void;
}) {
  const { computers } = useComputers(service, onExpired);
  const { inboxes, retry } = useAccountInbox(service, computers?.environments, active);
  const attention = accountInboxView(inboxes, { kind: "all" }).attention;
  return (
    <View style={styles.root}>
      <View style={styles.root}>
        {/* 两个标签都保持挂载：切换时保留筛选、展开状态和核对结果，不重复核对推送带来的请求。 */}
        <View style={tab === "inbox" ? styles.root : styles.hidden}>
          <InboxScreen
            key={JSON.stringify(verification ?? null)}
            service={service}
            inboxes={inboxes}
            onRetry={retry}
            initialVerification={verification}
            openTerminal={openTerminal}
            showInSpaces={showInSpaces}
          />
        </View>
        <View
          style={tab === "spaces" ? [styles.root, !ANDROID && styles.iosSpaces] : styles.hidden}
        >
          {spaces}
        </View>
      </View>
      <TabBar tab={tab} onTab={onTab} attention={attention} />
    </View>
  );
}

function Badge({ count }: { count: number }) {
  const colors = useThemeColors();
  if (count === 0) return null;
  return (
    <View
      accessible={false}
      style={[
        ANDROID ? styles.androidBadge : styles.iosBadge,
        { backgroundColor: colors.destructive },
      ]}
    >
      <Text style={[styles.badgeText, { color: colors.destructiveForeground }]}>
        {count > 99 ? "99+" : count}
      </Text>
    </View>
  );
}

function TabBar({
  tab,
  onTab,
  attention,
}: {
  tab: HomeTab;
  onTab: (tab: HomeTab) => void;
  attention: number;
}) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const items = TABS.map((item) => {
    const selected = item.tab === tab;
    const badge = item.tab === "inbox" ? attention : 0;
    const color = ANDROID
      ? selected
        ? colors.foreground
        : colors.mutedForeground
      : selected
        ? colors.primary
        : colors.foreground;
    return (
      <Pressable
        key={item.tab}
        testID={`tab-${item.tab}`}
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        accessibilityLabel={badge > 0 ? `${item.label}，${badge} 个等你处理` : item.label}
        onPress={() => onTab(item.tab)}
        style={
          ANDROID
            ? styles.androidTab
            : [styles.iosTab, selected && { backgroundColor: colors.fill }]
        }
      >
        <View style={[styles.androidPill, ANDROID && selected && { backgroundColor: colors.fill }]}>
          <Icon accessible={false} name={item.icon} size={22} color={color} />
          <Badge count={badge} />
        </View>
        <Text
          style={[styles.tabLabel, { color }, selected && { fontWeight: ANDROID ? "700" : "600" }]}
        >
          {item.label}
        </Text>
      </Pressable>
    );
  });
  if (ANDROID)
    return (
      <View
        accessibilityRole="tablist"
        style={[
          styles.androidBar,
          { backgroundColor: colors.card, paddingBottom: Math.max(12, insets.bottom) },
        ]}
      >
        {items}
      </View>
    );
  return (
    <View
      pointerEvents="box-none"
      style={[styles.iosNav, { bottom: Math.max(16, insets.bottom - 4) }]}
    >
      <View accessibilityRole="tablist" style={styles.iosCapsule}>
        <GlassBackdrop shape="capsule" />
        {items}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  iosSpaces: { paddingBottom: 96 },
  hidden: { display: "none" },
  iosNav: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  iosCapsule: {
    height: 62,
    padding: 4,
    borderRadius: 999,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
  },
  iosTab: {
    width: 104,
    height: 54,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  androidBar: { flexDirection: "row", paddingTop: 12 },
  androidTab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4 },
  androidPill: {
    width: 64,
    height: 32,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  tabLabel: { fontSize: ANDROID ? 12 : 10, fontWeight: "500" },
  iosBadge: {
    position: "absolute",
    top: -6,
    left: 38,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  androidBadge: {
    position: "absolute",
    top: 0,
    right: 12,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { fontSize: 11, fontWeight: "600" },
});
