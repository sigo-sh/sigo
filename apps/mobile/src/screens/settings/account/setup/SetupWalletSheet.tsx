// 首次使用 sheet（SIGLA-1530，取代 SIGLA-1522 的未登录登录 sheet）—— 本机无账户时的唯一起步面。
// 三条路就在这张 sheet 上：新建 / 导入助记词（导入页分段可切私钥）/ 云恢复。发现云备份时标题改「Welcome back」、
// 「Restore N items」置顶。已有账户后再加，走 Accounts 的 Add account，不在这里开次级入口。
// - 「Restore N items」直达恢复页（ADR-0183 决策 6）：清单与本 sheet 共用同一份 React Query 缓存，输一次备份密码即恢复全部，
//   无勾选。N = 可恢复的本地钱包（`restorableBackupCount`）。
// - 云清单读失败不当作无备份（见 `setupWalletState`），给重试。
// - 已有账户（authed）⇒ 自动收起：入口都在未登录态，本 sheet 不对有账户的用户出现。
// - 本组件是 body：sheet 由写意图门宿主持有（`useAccountGate().requestLogin()`，ADR-0233），出口经 `onExit`——
//   去建 / 导入 / 恢复页是 `navigate`，门宿主等 sheet 原生关闭完成后再 push。
import { useEffect } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import type { Href } from "expo-router";

import { restorableBackupCountOf } from "@sigla/wallet/shell";

import { useAuthGateBranch } from "../../../../platform/auth/AuthGate";
import {
  useCloudBackupListing,
  useCloudProviderLabel,
} from "../../../../platform/key-vault/cloudBackupQueries";
import type { AccountGateSheetProps } from "../../../../platform/trading-write-intent/accountGate";
import { Button, SheetHeader, Spinner } from "../../../../ui";
import { CLOUD_UNAVAILABLE_HINTS } from "../../../wallet/cloudUnavailableHints";
import { selectSetupWalletCloudState } from "./setupWalletState";

function restoreRow(label: string, variant: "primary" | "secondary", onPress: () => void) {
  return (
    <Button
      key="restore"
      testID="setup-restore"
      size="large"
      full
      variant={variant}
      onPress={onPress}
    >
      {label}
    </Button>
  );
}

export function SetupWalletSheet({ onExit, onClose }: AccountGateSheetProps) {
  const { t, i18n } = useLingui();
  const branch = useAuthGateBranch();
  const listing = useCloudBackupListing();
  const restorableCount = restorableBackupCountOf(
    listing.data?.ok === true ? listing.data.listing : undefined,
  );

  // 有了账户（创建 / 恢复 / 登录成功）⇒ 收起
  useEffect(() => {
    if (branch.kind === "authed") onExit({ kind: "completed" });
  }, [branch.kind, onExit]);

  const cloud = selectSetupWalletCloudState({
    result: listing.data,
    isError: listing.isError,
    isFetching: listing.isFetching,
    restorableCount,
  });
  const provider = useCloudProviderLabel();

  const go = (href: Href) => onExit({ kind: "navigate", href });
  const create = (variant: "primary" | "secondary") => (
    <Button
      key="create"
      testID="setup-create"
      size="large"
      full
      variant={variant}
      onPress={() => go({ pathname: "/wallet/create", params: { returnTo: "previous" } })}
    >
      {t`Create a new wallet`}
    </Button>
  );
  const importPhrase = (
    <Button
      key="import"
      testID="setup-import"
      size="large"
      full
      variant="secondary"
      onPress={() =>
        go({ pathname: "/wallet/import", params: { kind: "mnemonic", returnTo: "previous" } })
      }
    >
      {t`Import with recovery phrase`}
    </Button>
  );

  let rows: readonly React.ReactNode[];
  switch (cloud.kind) {
    case "found":
      rows = [
        <Button
          key="restore"
          testID="setup-restore"
          size="large"
          full
          variant="primary"
          onPress={() => go("/wallet/restore")}
        >
          <Plural value={cloud.count} one="Restore # item" other="Restore # items" />
        </Button>,
        create("secondary"),
        importPhrase,
      ];
      break;
    case "none":
      rows = [
        create("primary"),
        importPhrase,
        restoreRow(
          i18n._(msg({ message: `Restore from ${ph({ provider })} backup` })),
          "secondary",
          () => go("/wallet/restore"),
        ),
      ];
      break;
    case "unreadable":
      rows = [
        create("primary"),
        importPhrase,
        restoreRow(
          i18n._(msg({ message: `Check ${ph({ provider })} backups again` })),
          "secondary",
          () => void listing.refetch(),
        ),
      ];
      break;
    case "unsupported":
      rows = [create("primary"), importPhrase];
      break;
    case "loading":
      rows = [
        create("primary"),
        importPhrase,
        <View
          key="restore"
          testID="setup-cloud-loading"
          className="h-14 items-center justify-center"
        >
          <Spinner />
        </View>,
      ];
      break;
  }

  return (
    <View testID="setup-wallet-sheet" className="px-gutter pb-4">
      {/* iOS 27 单页 sheet：任务名居中，Cancel 在 leading。三条起步路留在正文按钮上。 */}
      <SheetHeader
        title={cloud.kind === "found" ? t`Welcome back` : t`Set up your wallet`}
        titleTestID="setup-title"
        cancel={{
          label: t({ message: "Close", context: "dialog-action" }),
          onPress: onClose,
          testID: "setup-close",
        }}
      />
      <Text className="font-normal text-body leading-5 text-muted-foreground">
        {cloud.kind === "found"
          ? i18n._(
              msg({
                message: `We found Sigla backups in your ${ph({ provider })}. Restore them, or start with a new wallet.`,
              }),
            )
          : t`You need a wallet to deposit and trade. Your keys stay on this device.`}
      </Text>
      {cloud.kind === "unreadable" && (
        <Text
          testID="setup-cloud-unreadable"
          className="font-normal mt-3 text-body leading-5 text-text-3"
        >
          {cloud.unavailable === undefined
            ? t`Couldn’t check your cloud backups. Check your connection and try again.`
            : i18n._(CLOUD_UNAVAILABLE_HINTS[cloud.unavailable])}
        </Text>
      )}
      <View className="mt-5 gap-[12px]">{rows}</View>
      <Text className="font-normal mt-[12px] text-center text-label leading-[18px] text-text-3">
        {t`Sigla never sees your recovery phrase.`}
      </Text>
    </View>
  );
}
