import { useEffect, useState } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";

import { computerStatus } from "../account/computer-status.ts";
import { isOfficial } from "../account/service-choice.ts";
import type { Computer } from "../account/use-computers.ts";
import type { ComputerInbox } from "../inbox/account-inbox-feed.ts";
import { KEY_ROWS } from "../inbox/quick-reply-view.ts";
import { useMobilePlatform } from "../platform/theme/themeState.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { syncPushPreference } from "../push-notifications.ts";
import {
  Button,
  Callout,
  FormScrollView,
  Icon,
  SettingsGroup,
  SettingsRow,
  Toggle,
  TopAppBar,
  type IconName,
} from "../ui/index.ts";
import { openNotificationSettings, useNotificationStatus } from "./notification-status.ts";
import { setPreference, usePreferences } from "./preferences.ts";
import { flushPreferencePending, markPreferencePending } from "./push-preference-sync.ts";

// 设置页（IOSSettings 画板）：账号、电脑、通知、输入四组。iOS 右上「完成」加大标题，Android 用 M3
// top app bar 带返回。与画板的偏差（局域网直连、按键栏自定义、听写、锁屏摘要开关、图标底色）见设计稿 README。

/** 一台电脑这一行的副标题：在线时带上它的 Inbox 里有几个终端。 */
function computerSub(computer: Computer, inbox: ComputerInbox | undefined, now: number) {
  const status = computerStatus(computer, now);
  if (!computer.online || !inbox?.inbox) return status;
  const { entries, fallback } = inbox.inbox;
  return `${status} · ${(fallback ?? entries).length} 个终端`;
}

function RowIcon({ name }: { name: IconName }) {
  const colors = useThemeColors();
  return (
    <View style={[styles.rowIcon, { backgroundColor: colors.fill2 }]}>
      <Icon accessible={false} name={name} size={18} color={colors.foreground} />
    </View>
  );
}

function StatusDot({ online }: { online: boolean }) {
  const colors = useThemeColors();
  return (
    <View style={styles.dotBox}>
      <View style={[styles.dot, { backgroundColor: online ? colors.statusDone : colors.text3 }]} />
    </View>
  );
}

function SettingsHeader({ onDone }: { onDone: () => void }) {
  const platform = useMobilePlatform();
  if (platform === "android") return <TopAppBar title="设置" onBack={onDone} />;
  return (
    <View>
      <View style={styles.doneBar}>
        <Button size="regular" variant="secondary" onPress={onDone} testID="settings-done">
          完成
        </Button>
      </View>
      <Text
        accessibilityRole="header"
        style={styles.title}
        className="text-display font-bold text-foreground"
      >
        设置
      </Text>
    </View>
  );
}

export function SettingsScreen({
  service,
  account,
  computers,
  readAt,
  inboxes,
  onDone,
  onOpenAccount,
  onOpenComputer,
}: {
  service: URL;
  account: { name: string; email: string };
  computers: readonly Computer[] | undefined;
  /** 电脑列表读到的时间：离线时长按它算。 */
  readAt: number;
  inboxes: readonly ComputerInbox[];
  onDone: () => void;
  /** 账号行：进现有的账号页（Spaces 的「我的电脑」）。 */
  onOpenAccount: () => void;
  onOpenComputer: (computer: Computer) => void;
}) {
  const preferences = usePreferences();
  const notificationStatus = useNotificationStatus();
  const [syncFailed, setSyncFailed] = useState(false);
  const [syncing, setSyncing] = useState<AbortController>();
  useEffect(() => () => syncing?.abort(), [syncing]);

  // Android 系统返回关掉设置页。
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onDone();
      return true;
    });
    return () => back.remove();
  }, [onDone]);

  async function changeDoneOnlyWhenAway(on: boolean) {
    syncing?.abort();
    const controller = new AbortController();
    setSyncing(controller);
    setSyncFailed(false);
    const online = inboxes.filter(({ connected }) => connected).map(({ computer }) => computer.id);
    const all = (computers ?? inboxes.map(({ computer }) => computer)).map(({ id }) => id);
    try {
      await setPreference("doneOnlyWhenAway", on);
      // 先把账号下每台电脑记成待同步，再补登记在线的；离线的等连上时由 usePushPreferenceSync 补。
      await markPreferencePending(service, all);
      await flushPreferencePending(service, online, controller.signal, (ids, signal) =>
        syncPushPreference(service, ids, signal),
      );
    } catch {
      if (!controller.signal.aborted) setSyncFailed(true);
    } finally {
      if (!controller.signal.aborted) setSyncing(undefined);
    }
  }

  const official = isOfficial(service);
  const keyCount = KEY_ROWS.reduce((count, row) => count + row.length, 0);
  return (
    <View style={styles.screen} className="bg-grouped-background" testID="settings">
      <SettingsHeader onDone={onDone} />
      <FormScrollView className="bg-grouped-background" contentContainerClassName="p-4 gap-6">
        <SettingsGroup caption="账号">
          <SettingsRow
            label={account.name}
            sub={`${account.email} · ${official ? "官方服务器" : `自定义服务器 ${service.host}`}`}
            leading={<RowIcon name="person-circle-outline" />}
            chevron
            accessibilityRole="button"
            onPress={onOpenAccount}
            testID="settings-account"
          />
        </SettingsGroup>
        <SettingsGroup caption="电脑" footer="在电脑上装 Sigo 并登录同一账号即可添加。">
          {computers?.length ? (
            computers.map((computer) => {
              const sub = computerSub(
                computer,
                inboxes.find((inbox) => inbox.computer.id === computer.id),
                readAt,
              );
              return (
                <SettingsRow
                  key={computer.id}
                  label={computer.name}
                  sub={sub}
                  leading={<StatusDot online={computer.online} />}
                  chevron={computer.online}
                  accessibilityRole="button"
                  accessibilityLabel={`${computer.name}，${sub}`}
                  {...(computer.online && { onPress: () => onOpenComputer(computer) })}
                  testID={`settings-computer-${computer.id}`}
                />
              );
            })
          ) : (
            <SettingsRow label={computers ? "还没有电脑" : "正在读取电脑…"} />
          )}
        </SettingsGroup>
        <SettingsGroup caption="通知">
          <SettingsRow
            label="等你处理"
            sub={notificationStatus ?? "正在读取系统通知设置…"}
            leading={<RowIcon name="notifications-outline" />}
            chevron
            accessibilityRole="button"
            accessibilityLabel={`等你处理，${notificationStatus ?? ""}，打开系统通知设置`}
            onPress={() => void openNotificationSettings().catch(() => undefined)}
            testID="settings-notification-status"
          />
          <SettingsRow
            label="完成"
            sub="只在离开电脑时提醒"
            leading={<RowIcon name="checkmark-circle-outline" />}
            control={
              <Toggle
                on={preferences.doneOnlyWhenAway}
                onChange={(on) => void changeDoneOnlyWhenAway(on)}
                accessibilityLabel="完成，只在离开电脑时提醒"
                testID="settings-done-only-when-away"
              />
            }
          />
        </SettingsGroup>
        {syncFailed && (
          <Callout tone="destructive" alert testID="settings-push-sync-failed">
            没能把提醒设置同步到所有电脑，请检查网络后重新切换一次。
          </Callout>
        )}
        <SettingsGroup caption="输入">
          <SettingsRow
            label="按键栏"
            leading={<RowIcon name="keypad-outline" />}
            value={`${keyCount} 键`}
          />
          <SettingsRow
            label="接管前确认"
            sub="关闭时，输入即接管"
            leading={<RowIcon name="swap-horizontal-outline" />}
            control={
              <Toggle
                on={preferences.confirmTakeover}
                onChange={(on) => void setPreference("confirmTakeover", on).catch(() => undefined)}
                accessibilityLabel="接管前确认"
                testID="settings-confirm-takeover"
              />
            }
          />
        </SettingsGroup>
      </FormScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  doneBar: {
    height: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    paddingHorizontal: 16,
  },
  title: { paddingTop: 6, paddingHorizontal: 20, paddingBottom: 2 },
  rowIcon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  dotBox: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  dot: { width: 9, height: 9, borderRadius: 999 },
});
