import type { TerminalReference } from "@sigo/terminals/contract";
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useComputers } from "./account/use-computers.ts";
import { InboxScreen, type InboxVerification } from "./inbox/inbox-screen.tsx";
import { accountInboxView } from "./inbox/inbox-view.ts";
import { useAccountInbox } from "./inbox/use-account-inbox.ts";
import { SettingsScreen } from "./settings/settings-screen.tsx";
import { HOME_TAB_BAR_CLEARANCE, HomeTabBar, type TabBarItem } from "./ui/index.ts";

// 登录后的首页：手机屏幕放不下桌面的侧栏，用 Inbox / Spaces 底部标签，名字与桌面一致（设计决策）。
// iOS 是悬浮玻璃胶囊（IOSInbox），Android 是 Material 3 底部导航栏（AndroidInbox），由组件库 HomeTabBar 分派。

export type HomeTab = "inbox" | "spaces";

function tabItems(attention: number): TabBarItem<HomeTab>[] {
  return [
    {
      key: "inbox",
      label: "Inbox",
      icon: "file-tray-outline",
      badge: attention,
      badgeLabel: `${attention} 个等你处理`,
    },
    { key: "spaces", label: "Spaces", icon: "browsers-outline" },
  ];
}

export function HomeTabs({
  service,
  active,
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
  /** 设置页账号组显示的账号。 */
  account: { name: string; email: string };
  /** 设置页账号行：切到 Spaces 的「我的电脑」（账号页）。 */
  onOpenAccount: () => void;
  onExpired: () => void;
}) {
  const { computers, readAt } = useComputers(service, onExpired);
  const { inboxes, retry } = useAccountInbox(service, computers?.environments, active);
  const attention = accountInboxView(inboxes, { kind: "all" }).attention;
  /** 设置页盖在两个标签上；标签保持挂载，关掉后筛选和展开状态还在。 */
  const [settings, setSettings] = useState(false);
  return (
    <View style={styles.root}>
      {settings && (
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
      )}
      <View style={settings ? styles.hidden : styles.root}>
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
            onSettings={() => setSettings(true)}
          />
        </View>
        {/* Spaces 是设置式分组页：标签栏让出的底部也铺 grouped-background，不露出白底。 */}
        <View
          className="bg-grouped-background"
          style={
            tab === "spaces"
              ? [styles.root, { paddingBottom: HOME_TAB_BAR_CLEARANCE }]
              : styles.hidden
          }
        >
          {spaces}
        </View>
      </View>
      {!settings && <HomeTabBar items={tabItems(attention)} selected={tab} onSelect={onTab} />}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  hidden: { display: "none" },
});
