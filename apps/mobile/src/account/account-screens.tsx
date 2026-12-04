import { Platform, StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import {
  Button,
  Callout,
  FormScrollView,
  Icon,
  IconHero,
  SettingsGroup,
  SettingsRow,
  SkeletonList,
  Spinner,
  useCopy,
  type IconName,
} from "../ui/index.ts";
import { DeleteAccountGroup } from "./account-deletion.tsx";
import { computerStatus } from "./computer-status.ts";
import { useComputers, type Computer } from "./use-computers.ts";

// 账号路径的页面：IOSSettings 的「账号」「电脑」两组、IOSStateNoMachine（「把下载链接发到电脑」
// 缺下载页，暂不做；右上角设置见 settings/settings-screen.tsx；短码确认入口见 device-confirm.tsx）。
// 欢迎与登录（IOSStateEmpty）在 welcome-screen.tsx；扫码入口进入 pair-screen.tsx（IOSPair）。

const PHONE_NAME = Platform.OS === "ios" ? "iPhone" : "phone";

function NoComputer({ name, onConfirmDevice }: { name: string; onConfirmDevice: () => void }) {
  const { copy, isCopied } = useCopy();
  const copied = isCopied("sigo login");
  return (
    <View style={styles.empty} testID="no-computer">
      <IconHero
        icon="laptop-outline"
        tone="accent"
        size="lg"
        title="No computer yet"
        className="px-3"
      >
        Install Sigo on a computer and sign in as {name}.{"\n"}It appears here automatically once
        the computer is online.
      </IconHero>
      <SettingsGroup footer={`CLI sign-in shows a device code. Confirm it on this ${PHONE_NAME}.`}>
        <SettingsRow
          label="Server has no GUI"
          sub={<Text className="font-mono text-label text-fg-muted">sigo login</Text>}
          leading={<RowIcon name="terminal-outline" />}
          control={
            <Button
              size="small"
              variant="ghost"
              leftIcon={copied ? "checkmark" : "copy-outline"}
              accessibilityLabel="Copy command"
              onPress={() => copy("sigo login")}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          }
        />
        <SettingsRow
          label="Enter device code from computer"
          leading={<RowIcon name="key-outline" />}
          chevron
          accessibilityRole="button"
          onPress={onConfirmDevice}
          testID="confirm-device-code"
        />
      </SettingsGroup>
      <View accessibilityLiveRegion="polite" style={styles.waiting}>
        <Spinner tone="neutral" />
        <Text className="text-body text-fg-muted">Waiting for computer to come online…</Text>
      </View>
    </View>
  );
}

function RowIcon({ name }: { name: IconName }) {
  const colors = useThemeColors();
  return (
    <View style={[styles.rowIcon, { backgroundColor: colors.fillRegular }]}>
      <Icon name={name} size={18} color={colors.fg} />
    </View>
  );
}

export function ComputersScreen({
  service,
  name,
  email,
  onOpen,
  onConfirmDevice,
  onSignOut,
  onDelete,
  onExpired,
}: {
  service: URL;
  name: string;
  email: string;
  onOpen: (computer: Computer) => void;
  /** 在手机上确认 `sigo login` 的短码。 */
  onConfirmDevice: () => void;
  onSignOut: () => void;
  onDelete: () => Promise<void>;
  onExpired: () => void;
}) {
  const { computers, readAt: now, failed, retry } = useComputers(service, onExpired);
  return (
    // 设置式分组页（IOSSettings）：页面铺 grouped-background，浅色下分组卡片才与底色分开。
    <FormScrollView className="bg-surface-grouped" contentContainerClassName="p-4 gap-6">
      {computers?.environments.length !== 0 && (
        <SettingsGroup caption="Account">
          <SettingsRow label={name} sub={`${email} · ${service.host}`} />
          <SettingsRow
            label="Confirm computer sign-in"
            sub="Enter the device code shown by sigo login"
            chevron
            accessibilityRole="button"
            onPress={onConfirmDevice}
            testID="confirm-device-code"
          />
        </SettingsGroup>
      )}
      {failed && (
        <Callout tone="destructive" action={{ label: "Retry", onPress: retry }}>
          Could not reach the server. The list may be out of date.
        </Callout>
      )}
      {!computers && !failed && (
        <SkeletonList
          count={2}
          accessibilityLabel="Loading My computers"
          itemClassName="h-[52px] w-full rounded-card"
          className="gap-2"
        />
      )}
      {computers && computers.environments.length === 0 && (
        <>
          <NoComputer name={name} onConfirmDevice={onConfirmDevice} />
          <SettingsGroup caption="Account">
            <SettingsRow label={name} sub={`${email} · ${service.host}`} />
          </SettingsGroup>
        </>
      )}
      {computers && computers.environments.length > 0 && (
        <SettingsGroup
          caption="My computers"
          footer="Install Sigo on a computer and sign in with the same account to add it."
        >
          {computers.environments.map((computer) => (
            <SettingsRow
              key={computer.id}
              label={computer.name}
              sub={computerStatus(computer, now)}
              leading={<StatusDot online={computer.online} />}
              chevron={computer.online}
              accessibilityRole="button"
              accessibilityLabel={`${computer.name}, ${computerStatus(computer, now)}`}
              {...(computer.online && { onPress: () => onOpen(computer) })}
            />
          ))}
        </SettingsGroup>
      )}
      <SettingsGroup>
        <SettingsRow label="Sign out" destructive onPress={onSignOut} accessibilityRole="button" />
      </SettingsGroup>
      <DeleteAccountGroup
        name={name}
        computers={computers?.environments.length}
        onDelete={onDelete}
      />
    </FormScrollView>
  );
}

function StatusDot({ online }: { online: boolean }) {
  const colors = useThemeColors();
  return (
    <View style={styles.dotBox}>
      <View
        style={[styles.dot, { backgroundColor: online ? colors.statusDone : colors.fgSubtle }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { gap: 28, paddingTop: 24 },
  waiting: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  dotBox: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  dot: { width: 9, height: 9, borderRadius: 999 },
});
