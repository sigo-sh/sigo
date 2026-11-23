// 设备页（ADR-0206 手机安装 + ADR-0207 §6 电脑，设计稿 mobile-devices）：本机、其他手机、各电脑。
// 电脑一台 = 一个设备会话 + 一把设备 agent；登出电脑要 master 签名撤销它的 agent，故只在手机上做（一次 Face ID）。
// 待撤销（已登出 / 已过期但 agent 仍在链上）单独标出并可一键撤销。用词统一「Log in / Log out」。
import type { ReactNode } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Redirect, useRouter } from "expo-router";

import { walletErrorKindOf } from "@sigla/account/shell";
import { useUserSession, type ComputerDevice, type LoginDevice } from "@sigla/users";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { isProfileCapabilityAvailable } from "../../../../platform/users/profileCapability";
import { useLeaveOnWalletSwitch } from "../../../../platform/users/useLeaveOnWalletSwitch";
import {
  userSessionMetadataOf,
  type UserSessionMetadata,
} from "../../../../platform/users/userSessionAccess";
import {
  Button,
  Callout,
  Card,
  CardButton,
  Header,
  Icon,
  LoadingPanel,
  Screen,
  SectionTitle,
  SettingsGroup,
  SettingsRow,
  StatePanel,
} from "../../../../ui";
import { useComputerDevices } from "../useComputerDevices";
import { ComputerRevocation } from "./ComputerRevocation";
import { useLoginDevices } from "./useLoginDevices";

export function LoginDevicesScreen() {
  const router = useRouter();
  const snapshot = useUserSession();
  const switched = useLeaveOnWalletSwitch(router.back);
  const metadata = userSessionMetadataOf(snapshot);
  if (!isProfileCapabilityAvailable()) return <Redirect href="/preferences" />;
  if (switched || metadata === null) return <Redirect href="/profile" />;
  return (
    <Devices
      key={JSON.stringify([
        metadata.apiOrigin,
        metadata.userId,
        metadata.revision,
        metadata.walletEpoch,
      ])}
      metadata={metadata}
    />
  );
}

function Devices({ metadata }: { readonly metadata: UserSessionMetadata }) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const computers = useComputerDevices(metadata, { revocations: true });
  const devices = computers.list.data ?? [];
  const logout = computers.logout;
  const logoutErrorKind = walletErrorKindOf(logout.error);
  const cancelled = logout.isError && logoutErrorKind === "userRejected";
  return (
    <Screen surface="grouped">
      <Header title={t`Devices`} />
      <ScrollView contentContainerClassName="gap-[18px] px-gutter pb-8 pt-1">
        {computers.revocation !== null && (
          <ComputerRevocation
            view={computers.revocation}
            busy={logout.isPending}
            onRevoke={(targets) => logout.mutate(targets)}
          />
        )}
        {logout.isError && !cancelled && (
          <Callout tone="short" alert>{t`Couldn’t log out. Try again.`}</Callout>
        )}

        <PhonesSection metadata={metadata} />

        <View>
          <SectionTitle>{t`Logged in on`}</SectionTitle>
          {computers.list.isPending && <LoadingPanel label={t`Loading devices…`} />}
          {computers.list.isError && (
            <StatePanel
              testID="devices-computers-error"
              message={t`Could not refresh devices.`}
              onRetry={() => {
                void computers.list.refetch();
              }}
              retryLabel={t`Try again`}
            />
          )}
          {computers.list.isSuccess &&
            (devices.length === 0 ? (
              <Card pad="lg">
                <Text className="text-body text-muted-foreground">{t`No computers are logged in.`}</Text>
              </Card>
            ) : (
              <Card pad="none" className="overflow-hidden">
                {devices.map((device, index) => (
                  <ComputerRow
                    key={device.session.sessionId}
                    device={device}
                    last={index === devices.length - 1}
                    busy={logout.isPending}
                    onLogOut={() => confirmLogOut(i18n, device, () => logout.mutate([device]))}
                  />
                ))}
              </Card>
            ))}
          <Text className="mt-[7px] px-gutter text-label text-muted-foreground">
            {t`Computers can trade but can’t withdraw or transfer. Logging one out revokes its trading key on Hyperliquid — you’ll confirm with Face ID.`}
          </Text>
        </View>

        <SettingsGroup>
          <SettingsRow
            label={t`Log in on a computer`}
            sub={t`Scan the code on Sigla Web or Desktop`}
            chevron
            testID="devices-scan"
            onPress={() => router.push("/scan")}
          />
          <SettingsRow
            label={t`Computer requests`}
            chevron
            testID="devices-sign-requests"
            onPress={() => router.push("/sign-requests")}
          />
          <SettingsRow
            label={t`Log out all computers`}
            destructive
            testID="devices-logout-all"
            onPress={() => {
              if (devices.length === 0 || logout.isPending) return;
              Alert.alert(
                t`Log out all computers?`,
                t`Every computer loses its login and its trading key. You’ll confirm with Face ID.`,
                [
                  { text: t`Cancel`, style: "cancel" },
                  {
                    text: t`Log out all`,
                    style: "destructive",
                    onPress: () => logout.mutate(devices),
                  },
                ],
              );
            }}
          />
        </SettingsGroup>
      </ScrollView>
    </Screen>
  );
}

/** agent 在链上 ⇒ 金库原生确认面就是确认（Face ID）；没上链 ⇒ 只结束会话，先问一句。 */
function confirmLogOut(i18n: I18n, device: ComputerDevice, run: () => void) {
  if (device.agentOnChain) {
    run();
    return;
  }
  Alert.alert(
    i18n._(msg`Log out this computer?`),
    i18n._(msg`It will need a new QR code to log in again.`),
    [
      { text: i18n._(msg`Cancel`), style: "cancel" },
      { text: i18n._(msg`Log out`), style: "destructive", onPress: run },
    ],
  );
}

function computerName(i18n: I18n, device: ComputerDevice): string {
  const label = device.session.deviceLabel ?? i18n._(msg`Computer`);
  return device.session.client === "desktop" ? `${label} · Sigla Desktop` : `${label} · Web`;
}

function ComputerRow({
  device,
  last,
  busy,
  onLogOut,
}: {
  readonly device: ComputerDevice;
  readonly last: boolean;
  readonly busy: boolean;
  readonly onLogOut: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const { session } = device;
  const day = (value: string | number) =>
    i18n.date(new Date(value), { month: "short", day: "numeric" });
  const lastSeen = Date.parse(session.lastSeenAt ?? session.createdAt);
  const activity =
    device.state === "revokePending"
      ? session.endedAt === null
        ? i18n._(msg({ message: `Login expired ${ph({ date: day(session.expiresAt) })}` }))
        : i18n._(msg({ message: `Logged out ${ph({ date: day(session.endedAt) })}` }))
      : device.activeNow
        ? t`Active now`
        : i18n._(msg({ message: `Last active ${ph({ date: day(lastSeen) })}` }));
  const where = session.ipGeo === null ? activity : `${session.ipGeo} · ${activity}`;
  const expiry =
    device.state === "revokePending"
      ? t`Trading key still active`
      : device.agentExpiresAt !== null
        ? i18n._(
            msg({ message: `Trading key expires ${ph({ date: day(device.agentExpiresAt) })}` }),
          )
        : device.agentOnChain
          ? t`Trading enabled`
          : t`Trading not enabled`;
  return (
    <View
      testID={`computer-${session.sessionId}`}
      className={`flex-row items-center gap-3 p-[14px] ${last ? "" : "border-b border-hair"}`}
    >
      <View className="h-[40px] w-[40px] items-center justify-center rounded-lg bg-fill-2">
        <Icon
          name={session.client === "desktop" ? "laptop-outline" : "browsers-outline"}
          size={20}
          color={colors.foreground}
        />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-title font-bold text-foreground">{computerName(i18n, device)}</Text>
        <Text className="text-body text-muted-foreground">{where}</Text>
        <Text
          className={`text-label ${device.state === "revokePending" ? "text-warning" : "text-text-3"}`}
        >
          {expiry}
        </Text>
      </View>
      {device.state === "active" && (
        <CardButton size="sm" tone="short" disabled={busy} label={t`Log out`} onPress={onLogOut} />
      )}
    </View>
  );
}

/** 本机 + 其他手机（ADR-0206：按安装归属，远程登出联动会话与推送）。 */
function PhonesSection({ metadata }: { readonly metadata: UserSessionMetadata }) {
  const { t, i18n } = useLingui();
  const { list, revoke, completion, status } = useLoginDevices(metadata);
  const phones = list.data?.pages.flatMap((page) => page.items) ?? [];
  const current = phones.find((phone) => phone.current);
  const others = phones.filter((phone) => !phone.current);
  const pending = revoke.isPending || (status === "revoking" && !completion.isError);
  return (
    <>
      <View>
        <SectionTitle>{t`This phone`}</SectionTitle>
        <Card pad="none">
          <PhoneRow
            name={current?.name ?? t`This phone`}
            detail={t`Holds your wallet · approves new devices, withdrawals and transfers`}
            last
          />
        </Card>
      </View>
      {list.isError && (
        <StatePanel
          testID="devices-read-error"
          message={t`Could not refresh devices.`}
          onRetry={() => {
            void list.refetch();
          }}
          retryLabel={t`Try again`}
        />
      )}
      {others.length > 0 && (
        <View>
          <SectionTitle>{t`Other phones`}</SectionTitle>
          <Card pad="none" className="overflow-hidden">
            {others.map((phone, index) => (
              <PhoneRow
                key={phone.deviceId}
                name={phone.name}
                detail={phone.system}
                last={index === others.length - 1}
                action={
                  <CardButton
                    size="sm"
                    tone="short"
                    disabled={pending}
                    label={phone.status === "revoking" ? t`Retry` : t`Log out`}
                    onPress={() => confirmPhoneLogOut(i18n, phone, () => revoke.mutate(phone))}
                  />
                }
              />
            ))}
          </Card>
          {list.hasNextPage && (
            <Button
              variant="link"
              loading={list.isFetchingNextPage}
              onPress={() => {
                void list.fetchNextPage();
              }}
            >{t`Load more devices`}</Button>
          )}
          <Text className="mt-[7px] px-gutter text-label text-muted-foreground">
            {t`Logging out a phone ends this account’s login and notifications there. It doesn’t erase that phone’s wallet. Cloud Bot routines keep running.`}
          </Text>
        </View>
      )}
      {revoke.isError && (
        <Callout tone="warning" alert>{t`Log out isn’t confirmed. Try again.`}</Callout>
      )}
      {status === "revoking" && !completion.isError && (
        <Callout tone="info">{t`Logging out. Waiting for that phone’s connections to close.`}</Callout>
      )}
      {completion.isError && (
        <StatePanel
          testID="devices-revoke-error"
          message={t`Could not confirm the phone logged out. Check again.`}
          onRetry={() => {
            void completion.refetch();
          }}
          retryLabel={t`Check again`}
        />
      )}
    </>
  );
}

function confirmPhoneLogOut(i18n: I18n, phone: LoginDevice, run: () => void) {
  Alert.alert(
    i18n._(msg({ message: `Log out ${ph({ name: phone.name })}?` })),
    i18n._(msg`This account loses its login and notifications on that phone.`),
    [
      { text: i18n._(msg`Cancel`), style: "cancel" },
      { text: i18n._(msg`Log out`), style: "destructive", onPress: run },
    ],
  );
}

function PhoneRow({
  name,
  detail,
  last,
  action,
}: {
  readonly name: string;
  readonly detail: string;
  readonly last: boolean;
  readonly action?: ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <View className={`flex-row items-center gap-3 p-[14px] ${last ? "" : "border-b border-hair"}`}>
      <View className="h-[40px] w-[40px] items-center justify-center rounded-lg bg-fill-2">
        <Icon name="phone-portrait-outline" size={20} color={colors.foreground} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-title font-bold text-foreground">{name}</Text>
        <Text className="text-body text-muted-foreground">{detail}</Text>
      </View>
      {action}
    </View>
  );
}
