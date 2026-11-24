import type { AccountProvider } from "@herdbeat/accounts/contract";
import type { AccountEnvironments } from "@herdbeat/relay/contract";
import * as AppleAuthentication from "expo-apple-authentication";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, StyleSheet, Text, useColorScheme, View } from "react-native";

import { FONT_FAMILY } from "../platform/theme/fontFamily.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import {
  Button,
  Callout,
  FormScrollView,
  SettingsGroup,
  SettingsRow,
  SkeletonList,
  useCopy,
} from "../ui/index.ts";
import { AccountSessionExpired, readAccountEnvironments } from "./account-api.ts";
import { readBearer } from "./account-client.ts";
import { DeleteAccountGroup } from "./account-deletion.tsx";
import { computerStatus } from "./computer-status.ts";
import { isOfficial } from "./service-choice.ts";
import { ServiceSwitch } from "./service-switch.tsx";

// 账号路径的页面：IOSStateEmpty（欢迎与登录）、IOSSettings 的「账号」「电脑」两组、IOSStateNoMachine。
// 扫码（HERD-51）、「先看演示」不在本票。

const PROVIDER_LABELS: Record<AccountProvider, string> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

/**
 * Sign in with Apple 只在 iOS 上用原生授权面板提供（设计稿与审核指南 4.8）；Android 不显示。
 * 按 IOSStateEmpty 画板放在第一位，用系统按钮保证符合 Apple 的按钮规范。
 */
function AppleSignInButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const scheme = useColorScheme();
  return (
    <View
      pointerEvents={disabled ? "none" : "auto"}
      style={disabled && styles.disabled}
      accessibilityState={{ disabled }}
    >
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
        buttonStyle={
          scheme === "dark"
            ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
            : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
        }
        cornerRadius={26}
        style={styles.appleButton}
        onPress={onPress}
      />
    </View>
  );
}

/** 「我的电脑」后台刷新间隔：电脑上线后自动出现在列表里。 */
const REFRESH_MS = 10_000;

export type Computer = AccountEnvironments["environments"][number];

export function WelcomeScreen({
  service,
  providers,
  signingIn,
  signInFailed,
  accountDeleted,
  onSignIn,
  onOpenLink,
  onChangeService,
}: {
  service: URL;
  providers: AccountProvider[];
  signingIn: AccountProvider | undefined;
  signInFailed: boolean;
  accountDeleted: boolean;
  onSignIn: (provider: AccountProvider) => void;
  onOpenLink: () => void;
  onChangeService: (service: URL) => void;
}) {
  const colors = useThemeColors();
  // 原生 Apple 登录只对官方服务开放：nonce 由 App 生成，交给别的服务的 identityToken 能被拿去
  // 官方服务重放（docs/self-host.md）。自建服务的 Apple 登录走浏览器流程，另行支持。
  const apple = Platform.OS === "ios" && providers.includes("apple") && isOfficial(service);
  const browserProviders = providers.filter((provider) => provider !== "apple");
  return (
    <FormScrollView contentContainerClassName="p-6 gap-10">
      <View style={styles.hero}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>
          离开电脑，{"\n"}也能接着干活
        </Text>
        <Text style={[styles.lead, { color: colors.mutedForeground }]}>
          看哪个 agent 在等你，打开它的真实终端回复。
        </Text>
      </View>
      <View style={styles.actions}>
        {accountDeleted && <Callout tone="neutral">账号已删除。</Callout>}
        {apple && <AppleSignInButton disabled={!!signingIn} onPress={() => onSignIn("apple")} />}
        {browserProviders.map((provider, index) => (
          <Button
            key={provider}
            full
            size="large"
            variant={index === 0 && !apple ? "primary" : "secondary"}
            loading={signingIn === provider}
            disabled={!!signingIn}
            onPress={() => onSignIn(provider)}
          >
            {PROVIDER_LABELS[provider]}
          </Button>
        ))}
        {!apple && browserProviders.length === 0 && (
          <Callout tone="destructive">这个服务器没有开放登录方式。</Callout>
        )}
        {signInFailed && (
          <Callout tone="destructive" alert testID="sign-in-failed">
            登录没有完成，请重试。
          </Callout>
        )}
        <Button variant="ghost" onPress={onOpenLink}>
          用终端链接打开
        </Button>
        <ServiceSwitch service={service} onChange={onChangeService} />
      </View>
    </FormScrollView>
  );
}

function useComputers(service: URL, onExpired: () => void) {
  const [computers, setComputers] = useState<AccountEnvironments & { readAt: number }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const expired = useEffectEvent(onExpired);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const bearer = await readBearer(service);
        if (!bearer) throw new AccountSessionExpired("Signed out.");
        const next = await readAccountEnvironments(service, bearer, signal);
        if (signal.aborted) return;
        setComputers({ ...next, readAt: Date.now() });
        setFailed(false);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof AccountSessionExpired) {
          expired();
          return;
        }
        // 后台刷新失败时保留上次的列表。
        setFailed(true);
      }
      if (!signal.aborted) timer = setTimeout(() => void load(), REFRESH_MS);
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [attempt, service]);

  return { computers, failed, retry: () => setAttempt((value) => value + 1) };
}

function NoComputer({ name }: { name: string }) {
  const colors = useThemeColors();
  const { copy, isCopied } = useCopy();
  return (
    <View style={styles.empty} testID="no-computer">
      <Text accessibilityRole="header" style={[styles.emptyTitle, { color: colors.foreground }]}>
        还没有电脑
      </Text>
      <Text style={[styles.lead, { color: colors.mutedForeground }]}>
        在电脑上装 Herdbeat，用 {name} 登录。电脑上线后会自动出现在这里。
      </Text>
      <SettingsGroup caption="服务器没有图形界面">
        <SettingsRow
          label={<Text style={[styles.command, { color: colors.foreground }]}>herdbeat login</Text>}
          sub="命令行登录会显示一个短码，在浏览器上确认即可。"
          control={
            <Button
              size="small"
              variant="ghost"
              leftIcon={isCopied("herdbeat login") ? "checkmark" : "copy-outline"}
              accessibilityLabel="复制命令"
              onPress={() => copy("herdbeat login")}
            >
              {isCopied("herdbeat login") ? "已复制" : "复制"}
            </Button>
          }
        />
      </SettingsGroup>
      <Text style={[styles.waiting, { color: colors.text3 }]}>等待电脑上线…</Text>
    </View>
  );
}

export function ComputersScreen({
  service,
  name,
  email,
  onOpen,
  onSignOut,
  onDelete,
  onExpired,
}: {
  service: URL;
  name: string;
  email: string;
  onOpen: (computer: Computer) => void;
  onSignOut: () => void;
  onDelete: () => Promise<void>;
  onExpired: () => void;
}) {
  const { computers, failed, retry } = useComputers(service, onExpired);
  const now = computers?.readAt ?? 0;
  return (
    <FormScrollView contentContainerClassName="p-4 gap-6">
      <SettingsGroup caption="账号">
        <SettingsRow label={name} sub={`${email} · ${service.host}`} />
      </SettingsGroup>
      {failed && (
        <Callout tone="destructive" action={{ label: "重试", onPress: retry }}>
          暂时连不上服务器，列表可能不是最新的。
        </Callout>
      )}
      {!computers && !failed && (
        <SkeletonList
          count={2}
          accessibilityLabel="正在读取我的电脑"
          itemClassName="h-[52px] w-full rounded-card"
          className="gap-2"
        />
      )}
      {computers && computers.environments.length === 0 && <NoComputer name={name} />}
      {computers && computers.environments.length > 0 && (
        <SettingsGroup caption="我的电脑" footer="在电脑上装 Herdbeat 并登录同一账号即可添加。">
          {computers.environments.map((computer) => (
            <SettingsRow
              key={computer.id}
              label={computer.name}
              sub={computerStatus(computer, now)}
              leading={<StatusDot online={computer.online} />}
              chevron={computer.online}
              accessibilityRole="button"
              accessibilityLabel={`${computer.name}，${computerStatus(computer, now)}`}
              {...(computer.online && { onPress: () => onOpen(computer) })}
            />
          ))}
        </SettingsGroup>
      )}
      <SettingsGroup>
        <SettingsRow label="退出登录" destructive onPress={onSignOut} accessibilityRole="button" />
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
      <View style={[styles.dot, { backgroundColor: online ? colors.success : colors.text3 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { gap: 12, paddingTop: 48 },
  title: { fontSize: 34, lineHeight: 40, fontWeight: "700" },
  lead: { fontSize: 15, lineHeight: 21 },
  actions: { gap: 10, marginTop: 32 },
  appleButton: { height: 52, width: "100%" },
  disabled: { opacity: 0.5 },
  empty: { gap: 16 },
  emptyTitle: { fontSize: 22, fontWeight: "700" },
  command: { fontFamily: FONT_FAMILY.mono[400], fontSize: 15 },
  waiting: { textAlign: "center", fontSize: 13 },
  dotBox: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  dot: { width: 9, height: 9, borderRadius: 999 },
});
