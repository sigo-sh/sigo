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

// Signed-in home screen: phone screens cannot fit the desktop sidebar, so bottom tabs named Inbox / Spaces match desktop (design decision).
// Bottom navigation aligns with Sigla: NativeTabs inside HomeTabBar handles system glass / Material 3 and the tab container.
// Wide windows (iPad split view, IPadSplit) use a sidebar: "Jump to terminal or Space" at top, Inbox above, Spaces docked at bottom (max 45%);
// both sections stay visible and scroll independently, and Spaces is collapsible with no bottom tabs. The shell owns tab selection and Spaces expansion state.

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
  /** Sidebar layout for wide windows (iPad split); otherwise bottom tabs on phones. */
  split: boolean;
  /** Terminal highlighted in the sidebar: the one currently viewed in the right pane. */
  selected: TerminalReference | undefined;
  viewed: TerminalReference | undefined;
  /** In wide windows, Quick reply opens inline in the right pane instead of a modal sheet. */
  onInlineReply: ((reply: InlineQuickReply) => void) | undefined;
  /** App is in foreground: pause all Inbox streams when backgrounded. */
  active: boolean;
  /** Whether the Spaces section is expanded in wide windows; the shell uses this to decide whether to keep polling (SIGO-195 review A9). */
  spacesOpen: boolean;
  onSpacesOpen: (open: boolean) => void;
  tab: HomeTab;
  onTab: (tab: HomeTab) => void;
  /** Request carried by tapping a push notification; verified upon entering Inbox. */
  verification: InboxVerification | undefined;
  spaces: ReactNode;
  /** `title`: known terminal title when opened from sidebar; `place`: working directory and computer name for the right-pane subtitle. */
  openTerminal: (reference: TerminalReference, title?: string, place?: TerminalPlace) => void;
  /** Switch to Spaces and open this computer. */
  showInSpaces: (computer: { id: string; name: string }) => void;
  /** Account shown in the Settings account section. */
  account: { name: string; email: string };
  /** Settings account row: switch to "My computers" in Spaces (account screen). */
  onOpenAccount: () => void;
  onExpired: () => void;
}) {
  const { computers, readAt, retry: refreshComputers } = useComputers(service, onExpired);
  useLiveActivitySync(service);
  const { feed, inboxes, retry } = useAccountInbox(service, computers?.environments, active);
  usePushPreferenceSync(service, inboxes);
  const attention = accountInboxView(inboxes, { kind: "all" }).attention;
  /** Settings overlays both tabs while keeping them mounted so filters and expansion state are preserved on close. */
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
                {/* Spaces in the iPad sidebar scrolls independently; safe area on phones is handled by native tabs. */}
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
  /** Spaces is docked at the bottom up to 45% of sidebar height (design decision); content scrolls inside. */
  docked: { maxHeight: "45%", flexShrink: 1 },
  spacesContent: { flexShrink: 1 },
});
