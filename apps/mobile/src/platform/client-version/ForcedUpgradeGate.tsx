import { useSyncExternalStore } from "react";
import { Linking, Platform, StyleSheet, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { applicationId } from "expo-application";

import { platformRuntime } from "../../boot/platformRuntime";
import { Button } from "../../ui";
import { upgradeLinks } from "./appStoreLink";
import { mobileClientVersionStatus } from "./mobileClientVersion";

/**
 * 强制升级页（ADR-0319 §6）：服务端以 426 `CLIENT_VERSION_UNSUPPORTED` 拒了本原生版本后，阻断式盖住整个 App（根布局最后一个兄弟，
 * 压在导航树与 App 锁之上），只留「去升级」：mainnet 去 App Store、testnet 去 TestFlight（两个 App，ADR-0303），Android 去 Google Play。
 * 被拒后传输层不再发自家请求，本页不提供返回。
 */
export function ForcedUpgradeGate() {
  const rejected = useSyncExternalStore(
    mobileClientVersionStatus.subscribe,
    mobileClientVersionStatus.snapshot,
    mobileClientVersionStatus.snapshot,
  );
  if (rejected === null) return null;
  return <ForcedUpgradeScreen />;
}

function ForcedUpgradeScreen() {
  const { t } = useLingui();
  const network = platformRuntime.network.getCurrentNetwork();
  const os = Platform.OS === "android" ? "android" : "ios";
  const links = upgradeLinks(network, os, applicationId ?? "");
  const testFlight = os === "ios" && network === "testnet";

  const body =
    os === "android"
      ? t`This version of Sigla is no longer supported. Update from Google Play to continue.`
      : testFlight
        ? t`This version of Sigla Testnet is no longer supported. Install the latest build from TestFlight to continue.`
        : t`This version of Sigla is no longer supported. Update from the App Store to continue.`;

  return (
    <View
      style={StyleSheet.absoluteFill}
      className="items-center justify-center bg-background px-8"
      accessibilityViewIsModal
      testID="forced-upgrade"
    >
      <View className="w-full items-center gap-3">
        <Text
          accessibilityRole="header"
          className="text-center text-title font-semibold text-foreground"
        >
          {t`Update Required`}
        </Text>
        <Text className="text-center text-body text-muted-foreground">{body}</Text>
      </View>
      <View className="absolute inset-x-8 bottom-16">
        <Button
          full
          size="large"
          testID="forced-upgrade-open-store"
          onPress={() => {
            void Linking.openURL(links.primary).catch(() => Linking.openURL(links.fallback));
          }}
        >
          {testFlight ? t`Open TestFlight` : t`Update Sigla`}
        </Button>
      </View>
    </View>
  );
}
