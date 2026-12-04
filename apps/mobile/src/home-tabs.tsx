import { viewedTurnKey, type TerminalReference } from "@sigo/terminals/contract";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useComputers } from "./account/use-computers.ts";
import { markInboxEntry } from "./environment-api.ts";
import { relayConnectionFor } from "./environment/relay.ts";
import {
  InboxScreen,
  type InboxVerification,
  type InlineQuickReply,
} from "./inbox/inbox-screen.tsx";
import { accountInboxView, inboxEntryForReference } from "./inbox/inbox-view.ts";
import { useAccountInbox } from "./inbox/use-account-inbox.ts";
import { useLiveActivitySync } from "./live-activity.ts";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { SettingsScreen } from "./settings/settings-screen.tsx";
import { usePushPreferenceSync } from "./settings/use-push-preference-sync.ts";
import { SidebarSearchResults } from "./split/sidebar-search-results.tsx";
import { searchSidebar } from "./split/sidebar-search.ts";
import type { TerminalPlace } from "./terminal-link.ts";
import { HomeTabBar, Icon, SearchField, type TabBarItem } from "./ui/index.ts";

// 登录后的首页：手机屏幕放不下桌面的侧栏，用 Inbox / Spaces 底部标签，名字与桌面一致（设计决策）。
// 底部导航与 Sigla 一致：HomeTabBar 内的 NativeTabs 承担系统玻璃 / Material 3 和标签页容器。
// 宽窗口（iPad 双栏，IPadSplit）是侧栏：顶部「跳转到终端或 Space」，Inbox 在上、Spaces 停靠底部（最多 45%），
// 两段同时可见、各自滚动，Spaces 可折叠；没有底部标签。外壳持有标签选择和 Spaces 展开状态。

export type HomeTab = "inbox" | "spaces";

function tabItems(attention: number): TabBarItem<HomeTab>[] {
  return [
    {
      key: "inbox",
      label: "Inbox",
      icon: { sf: "tray.fill", md: "inbox" },
      badge: attention,
      badgeLabel: `${attention} needs you`,
    },
    { key: "spaces", label: "Spaces", icon: { sf: "square.stack.fill", md: "view_agenda" } },
  ];
}

export function HomeTabs({
  service,
  split,
  selected,
  viewed,
  onInlineReply,
  active,
  spacesOpen,
  onSpacesOpen,
  tab,
  onTab,
  verification,
  spaces,
  openTerminal,
  showInSpaces,
  account,
  onOpenAccount,
  onExpired,
}: {
  service: URL;
  /** 宽窗口的侧栏布局（iPad 双栏）；否则是手机的底部标签。 */
  split: boolean;
  /** 侧栏里高亮的终端：右栏正在看的那个。 */
  selected: TerminalReference | undefined;
  viewed: TerminalReference | undefined;
  /** 宽窗口下快速回复在右栏内联打开，不弹页。 */
  onInlineReply: ((reply: InlineQuickReply) => void) | undefined;
  /** App 在前台：后台时停掉所有 Inbox 流。 */
  active: boolean;
  /** 宽窗口 Spaces 段是否展开；外壳据此决定是否继续轮询（SIGO-195 review A9）。 */
  spacesOpen: boolean;
  onSpacesOpen: (open: boolean) => void;
  tab: HomeTab;
  onTab: (tab: HomeTab) => void;
  /** 点按推送带来的请求，进 Inbox 后先核对。 */
  verification: InboxVerification | undefined;
  spaces: ReactNode;
  /** `title`：侧栏点开时已知的终端标题；`place`：工作目录与电脑名，右栏副标题用它。 */
  openTerminal: (reference: TerminalReference, title?: string, place?: TerminalPlace) => void;
  /** 切到 Spaces 并打开这台电脑。 */
  showInSpaces: (computer: { id: string; name: string }) => void;
  /** 设置页账号组显示的账号。 */
  account: { name: string; email: string };
  /** 设置页账号行：切到 Spaces 的「我的电脑」（账号页）。 */
  onOpenAccount: () => void;
  onExpired: () => void;
}) {
  const { computers, readAt, retry: refreshComputers } = useComputers(service, onExpired);
  useLiveActivitySync(service);
  const { feed, inboxes, retry } = useAccountInbox(service, computers?.environments, active);
  usePushPreferenceSync(service, inboxes);
  const attention = accountInboxView(inboxes, { kind: "all" }).attention;
  /** 设置页盖在两个标签上；标签保持挂载，关掉后筛选和展开状态还在。 */
  const [settings, setSettings] = useState(false);
  const [query, setQuery] = useState("");
  const seen = useRef<string>(undefined);
  const entry = viewed && inboxEntryForReference(inboxes, viewed);
  const completion = entry?.group === "done" ? viewedTurnKey(entry) : undefined;
  const token = viewed && feed.connectionToken(viewed.environmentId);
  const confirmSeen = useEffectEvent(() => {
    if (!active || !viewed || !token || (settings && !split)) {
      seen.current = undefined;
      return;
    }
    if (!entry || completion === undefined || seen.current === completion) return;
    seen.current = completion;
    void markInboxEntry(
      relayConnectionFor(service, viewed.environmentId),
      entry,
      "read",
      AbortSignal.timeout(15_000),
      () => feed.connectionToken(viewed.environmentId) === token,
    ).catch(() => {
      if (seen.current === completion) seen.current = undefined;
    });
  });
  const terminal = viewed && JSON.stringify(viewed);
  useEffect(() => {
    seen.current = undefined;
  }, [terminal]);
  useEffect(() => {
    confirmSeen();
  }, [active, completion, settings, split, terminal, token]);
  const colors = useThemeColors();
  const searching = split && query.trim() !== "";
  const inbox = (
    <InboxScreen
      key={JSON.stringify(verification ?? null)}
      service={service}
      inboxes={inboxes}
      feed={feed}
      onRetry={(id) => {
        refreshComputers();
        retry(id);
      }}
      initialVerification={verification}
      selected={selected}
      sidebar={split}
      onInlineReply={onInlineReply}
      openTerminal={openTerminal}
      showInSpaces={showInSpaces}
      onSettings={() => setSettings(true)}
    />
  );
  return (
    <View style={styles.root}>
      {settings && (
        <SafeAreaView
          style={styles.root}
          className="bg-surface-grouped"
          edges={split ? [] : ["bottom"]}
        >
          <SettingsScreen
            service={service}
            account={account}
            computers={computers?.environments}
            readAt={readAt}
            inboxes={inboxes}
            onDone={() => setSettings(false)}
            onOpenAccount={() => {
              setSettings(false);
              onOpenAccount();
            }}
            onOpenComputer={(computer) => {
              setSettings(false);
              showInSpaces(computer);
            }}
          />
        </SafeAreaView>
      )}
      <View style={settings ? styles.hidden : styles.root}>
        {!split ? (
          <HomeTabBar
            items={tabItems(attention)}
            selected={tab}
            onSelect={onTab}
            inbox={inbox}
            spaces={spaces}
            hidden={settings}
          />
        ) : (
          <View style={styles.search}>
            <SearchField
              placeholder="Jump to terminal or Space"
              value={query}
              onChangeText={setQuery}
              testID="sidebar-search"
              clearTestID="sidebar-search-clear"
            />
          </View>
        )}
        {split && (
          <>
            {searching && (
              <SidebarSearchResults
                result={searchSidebar(inboxes, query)}
                onOpenTerminal={(reference, title, place) => {
                  setQuery("");
                  openTerminal(reference, title, place);
                }}
                onOpenComputer={(computer) => {
                  setQuery("");
                  onSpacesOpen(true);
                  showInSpaces(computer);
                }}
              />
            )}
            <View style={searching ? styles.hidden : styles.root}>
              <View style={styles.root}>{inbox}</View>
              <View testID="sidebar-spaces" style={styles.docked}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Spaces"
                  accessibilityState={{ expanded: spacesOpen }}
                  testID="sidebar-spaces-toggle"
                  onPress={() => onSpacesOpen(!spacesOpen)}
                  style={[styles.spacesHeader, { borderTopColor: colors.line }]}
                >
                  <Text className="flex-1 text-title-lg font-semibold text-fg">Spaces</Text>
                  <Icon
                    accessible={false}
                    name={spacesOpen ? "chevron-down" : "chevron-up"}
                    size={14}
                    color={colors.fgMuted}
                  />
                </Pressable>
                {/* iPad 侧栏的 Spaces 独立滚动；手机的安全区由原生标签页提供。 */}
                <View
                  className="bg-surface-grouped"
                  style={spacesOpen ? styles.spacesContent : styles.hidden}
                >
                  {spaces}
                </View>
              </View>
            </View>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  hidden: { display: "none" },
  search: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  spacesHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  /** Spaces 停靠底部，最多占侧栏 45%（设计决策）；内容自己滚动。 */
  docked: { maxHeight: "45%", flexShrink: 1 },
  spacesContent: { flexShrink: 1 },
});
