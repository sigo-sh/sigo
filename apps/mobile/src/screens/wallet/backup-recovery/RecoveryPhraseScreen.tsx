// 助记词详情（SIGLA-1548，ADR-0182 · 稿 `backup.jsx` `PhraseDetailScreen`）：从 Backup & recovery 中枢进（`?vaultId=`）。
// 改名 · 显示助记词（原生展示页：一次 user presence、截屏空白、无复制）· 备份（手抄抽查 / 逐钱包云备份，沿用备份屏）·
// 组内全部账户（含隐藏，隐藏的就地取消隐藏）· 删除整粒助记词（删除屏：前置手抄抽查 + 一次 user presence）。
// - 删除会让账户列表变空 ⇒ 入口禁用并提示先添加另一个账户（命令层 `wouldEmptyList` 兜深链 / 并发）。
import { ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { normalizeAddress } from "@sigla/shared-kernel";
import type { SeedWallet } from "@sigla/wallet";
import { localWalletViewOf, walletBackupStatusOf } from "@sigla/wallet/shell";

import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { useLocalWallets } from "../../../platform/key-vault/localWallets";
import { Button, Header, LoadingPanel, Screen, SettingsGroup, SettingsRow } from "../../../ui";
import { useRecoveryPhraseName } from "../recoveryPhraseName";
import { useBackupStateLabel } from "../useBackupStateLabel";
import { PhraseAccountList } from "./PhraseAccountList";
import { PhraseNameRow } from "./PhraseNameRow";

export function RecoveryPhraseScreen() {
  const { t } = useLingui();
  const phraseName = useRecoveryPhraseName();
  const { vaultId } = useLocalSearchParams<{ vaultId?: string }>();
  const wallets = useLocalWallets();
  const wallet = wallets?.find(
    (candidate): candidate is SeedWallet =>
      candidate.kind === "seed" && candidate.vaultId === vaultId?.toLowerCase(),
  );
  const view = wallet && localWalletViewOf(wallet);
  const name =
    view === undefined
      ? t`Recovery phrase`
      : phraseName({ name: view.wallet.name, defaultNumber: view.defaultNumber });
  const header = <Header title={name} border={false} />;

  if (wallets === undefined) {
    return (
      <Screen surface="grouped">
        {header}
        <LoadingPanel fill />
      </Screen>
    );
  }
  if (wallet === undefined) {
    return (
      <Screen surface="grouped">
        {header}
        <Text
          testID="phrase-detail-missing"
          className="font-normal p-gutter text-body text-muted-foreground"
        >
          {t`This recovery phrase isn’t on this device.`}
        </Text>
      </Screen>
    );
  }

  return (
    <Screen surface="grouped">
      {header}
      <ScrollView
        contentContainerClassName="gap-6 px-gutter pb-8 pt-1"
        keyboardShouldPersistTaps="handled"
      >
        <PhraseNameRow vaultId={wallet.vaultId} displayName={name} />
        <SecretRows wallet={wallet} />
        <PhraseAccountList vaultId={wallet.vaultId} />
        <RemovePhraseButton wallet={wallet} />
      </ScrollView>
    </Screen>
  );
}

function SecretRows({ wallet }: { readonly wallet: SeedWallet }) {
  const { t } = useLingui();
  const router = useRouter();
  const backupLabel = useBackupStateLabel(wallet.backup);
  const { manual, cloud } = walletBackupStatusOf(wallet);
  const protectedBy = cloud
    ? manual
      ? t`Protected by your written copy and cloud backup.`
      : t`Protected by your cloud backup.`
    : manual
      ? t`Protected by your written copy.`
      : t`Not backed up. Write this phrase down or back it up to the cloud.`;
  return (
    <View>
      <SettingsGroup>
        <SettingsRow
          testID="phrase-detail-show"
          label={t`Show recovery phrase`}
          sub={t`Protected screen: no screenshots, no copying`}
          chevron
          onPress={() =>
            router.push({ pathname: "/wallet/export", params: { vaultId: wallet.vaultId } })
          }
        />
        <SettingsRow
          testID="phrase-detail-backup"
          label={t`Back up`}
          value={backupLabel}
          chevron
          onPress={() =>
            router.push({
              pathname: "/wallet/backup",
              params: { vaultId: wallet.vaultId, returnTo: "previous" },
            })
          }
        />
      </SettingsGroup>
      <Text
        testID="phrase-detail-protection"
        className="font-normal px-1 pt-2 text-label text-muted-foreground"
      >
        {protectedBy}
      </Text>
    </View>
  );
}

function RemovePhraseButton({ wallet }: { readonly wallet: SeedWallet }) {
  const { t } = useLingui();
  const router = useRouter();
  const { accounts } = useSavedAccounts();
  // 删完列表会空：名下账户就是全部已保存账户（含隐藏）。
  const wouldEmptyList = accounts.every(
    (account) =>
      account.source.kind === "localSeed" &&
      normalizeAddress(account.source.vaultId) === wallet.vaultId,
  );
  return (
    <View className="gap-2">
      <Button
        testID="phrase-detail-remove"
        variant="destructive"
        size="large"
        full
        disabled={wouldEmptyList}
        onPress={() =>
          router.push({ pathname: "/wallet/delete", params: { vaultId: wallet.vaultId } })
        }
      >
        {t`Remove recovery phrase`}
      </Button>
      {wouldEmptyList && (
        <Text
          testID="phrase-detail-remove-last"
          className="font-normal text-center text-label text-muted-foreground"
        >
          {t`Add another account before removing your last one.`}
        </Text>
      )}
    </View>
  );
}
