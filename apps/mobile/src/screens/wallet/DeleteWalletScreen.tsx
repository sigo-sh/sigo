// 删除本地钱包（ADR-0177，SIGLA-1485 · spec US 52）：显式命令 + 前置备份检查。入口：助记词从 Backup & recovery → 助记词详情
// （文案「Remove recovery phrase」，SIGLA-1548），导入私钥从账户详情。
// 「删除」先交给账户切换命令（`deleteLocalWallet`）：wallet 判本次删除前有没有刚过手抄抽查——元数据里的「已备份」
// （含导入助记词时的「视为已手抄」）不算数，删的是本机副本，纸条可能早丢了。被拦 ⇒ 本屏换成手抄流程（展示 + 抽查 3 格），
// 通过后回到确认面再删。删除本身一次认证销毁全部 key 与 seed，名下账户本机遗忘；用户取消认证 ⇒ 什么都不变。
// App 级云备份开着 ⇒ 确认面写明「同时从 iCloud 备份中删除」，删完连带删它的云文件（ADR-0183 决策 8，SIGLA-1550）；
// 云端没删成（离线）⇒ 本机照删，提示稍后自动从云端删。
// 删钱包不改变名下账户的 Bot 所有者状态（SIGLA-1664）：名下有账户时另提示一句 Bot 仍在云端运行、去 Bot 设置停用或删除。
import { useState } from "react";
import { Text } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { AccountSwitchError, classifyWalletError } from "@sigla/account/shell";
import { shortenAddress, type Address } from "@sigla/shared-kernel";
import { walletAddressesOf } from "@sigla/wallet/shell";

import { accountSwitcher, useAccountSwitchGate } from "../../platform/auth/accountSwitch";
import { notify } from "../../platform/feedback/feedback";
import { useCloudProviderLabel } from "../../platform/key-vault/cloudBackupQueries";
import {
  beginBackupSession,
  beginKeyExportSession,
  localWalletCommands,
  useCloudBackupSettings,
  useLocalWallets,
} from "../../platform/key-vault/localWallets";
import {
  BottomActionBar,
  Button,
  Callout,
  FieldError,
  FormScrollView,
  Header,
  IconHero,
  LoadingPanel,
  Screen,
} from "../../ui";
import { useReportAccountSwitchRejection } from "../portfolio/useReportAccountSwitchRejection";
import { ManualBackupFlow } from "./ManualBackupFlow";

type Step = { readonly kind: "confirm"; readonly checked: boolean } | { readonly kind: "check" };

export function DeleteWalletScreen() {
  const { t } = useLingui();
  const { vaultId } = useLocalSearchParams<{ vaultId?: string }>();
  const wallets = useLocalWallets();
  const wallet = wallets?.find((candidate) => candidate.vaultId === vaultId?.toLowerCase());
  const addresses = walletAddressesOf(wallet);
  const [step, setStep] = useState<Step>({ kind: "confirm", checked: false });
  const secret = wallet?.kind === "seed" ? "phrase" : "privateKey";
  const header = (
    <Header title={secret === "phrase" ? t`Remove recovery phrase` : t`Delete wallet`} />
  );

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
          testID="delete-wallet-missing"
          className="font-normal p-gutter text-body text-muted-foreground"
        >
          {t`This wallet isn’t on this device.`}
        </Text>
      </Screen>
    );
  }

  if (step.kind === "check") {
    return (
      <Screen surface="grouped">
        {header}
        <ManualBackupFlow
          secret={secret}
          introNotice={
            secret === "phrase"
              ? t`Before deleting, check that your written recovery phrase is correct. Without it, this wallet can’t be restored.`
              : t`Before deleting, check that your written private key is correct. Without it, this wallet can’t be restored.`
          }
          openSession={() =>
            wallet.kind === "seed"
              ? beginBackupSession(wallet.vaultId)
              : beginKeyExportSession(wallet.vaultId)
          }
          onVerified={async () => {
            const recorded = await localWalletCommands.recordManualBackupVerified(wallet.vaultId);
            if (!recorded.ok) throw new Error(recorded.reason);
            setStep({ kind: "confirm", checked: true });
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen surface="grouped">
      {header}
      <DeleteConfirm
        secret={secret}
        vaultId={wallet.vaultId}
        addresses={addresses}
        checked={step.checked}
        onCheckRequired={() => setStep({ kind: "check" })}
      />
    </Screen>
  );
}

function DeleteConfirm({
  secret,
  vaultId,
  addresses,
  checked,
  onCheckRequired,
}: {
  readonly secret: "phrase" | "privateKey";
  readonly vaultId: Address;
  readonly addresses: readonly Address[];
  readonly checked: boolean;
  readonly onCheckRequired: () => void;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const gate = useAccountSwitchGate();
  const reportGateRejection = useReportAccountSwitchRejection();
  const [deleting, setDeleting] = useState(false);
  const [checkRequired, setCheckRequired] = useState(false);
  const [failed, setFailed] = useState(false);
  const cloudBackupOn = useCloudBackupSettings()?.enabled === true;
  const provider = useCloudProviderLabel();
  const count = addresses.length;

  const remove = () => {
    if (deleting) return;
    setDeleting(true);
    setFailed(false);
    accountSwitcher
      .deleteLocalWallet(vaultId, {
        stopChaseSessions: gate.kind === "confirmStopChase",
      })
      .then((result) => {
        if (result.outcome === "deleted") {
          const removed = {
            phrase: {
              local: t`Recovery phrase removed from this device.`,
              cloud: t({
                message: `Recovery phrase removed from this device and your ${provider} backup.`,
              }),
            },
            privateKey: {
              local: t`Wallet deleted from this device.`,
              cloud: t({ message: `Wallet deleted from this device and your ${provider} backup.` }),
            },
          }[secret];
          // 开关关着时云端只是尽力删（重置前留下的旧文件），不对用户提云端
          notify(
            !cloudBackupOn
              ? removed.local
              : result.cloudBackup === "deleted"
                ? removed.cloud
                : t({
                    message: `Removed from this device. It will be deleted from your ${provider} backup once ${provider} can be reached.`,
                  }),
            "success",
          );
          router.dismissAll();
          return;
        }
        if (result.reason === "backupCheckRequired") setCheckRequired(true);
        else {
          // 删完列表会空：账户页已把入口禁用，这里兜深链 / 并发（别处刚把另一个账户删了）。
          if (result.reason === "wouldEmptyList") notify(t`Add another account first.`, "error");
          router.back();
        }
      })
      .catch((error: unknown) => {
        if (classifyWalletError(error) === "userRejected") return;
        if (error instanceof AccountSwitchError) reportGateRejection(error);
        else if (error instanceof AggregateError) {
          notify(
            t`Wallet deleted, but some of its data on this device couldn’t be cleared.`,
            "error",
          );
          router.dismissAll();
        } else setFailed(true);
      })
      .finally(() => setDeleting(false));
  };

  return (
    <>
      <FormScrollView className="flex-1" contentContainerClassName="gap-4 p-gutter">
        <IconHero
          icon="trash-outline"
          tone="short"
          size="lg"
          align="start"
          title={
            secret === "phrase"
              ? t`Remove this recovery phrase from this device?`
              : t`Delete this wallet from this device?`
          }
        >
          {t`This permanently erases the wallet’s keys from this device. Funds stay on-chain, but you can only get them back with your backup.`}
        </IconHero>
        {cloudBackupOn && (
          <Callout testID="delete-wallet-cloud" tone="warning" size="md">
            {t({
              message: `This also deletes it from your ${provider} backup, so restoring won’t bring it back. Make sure your written copy is safe.`,
            })}
          </Callout>
        )}
        <Text
          testID="delete-wallet-accounts"
          className="font-normal text-body leading-5 text-muted-foreground"
        >
          <Plural
            value={count}
            _0="No accounts on this device use this wallet."
            one="# account will be removed from this device:"
            other="# accounts will be removed from this device:"
          />
        </Text>
        {addresses.map((address) => (
          <Text key={address} className="font-mono text-body text-foreground">
            {shortenAddress(address)}
          </Text>
        ))}
        {count > 0 && (
          <Text
            testID="delete-wallet-bot-notice"
            className="font-normal text-body leading-5 text-muted-foreground"
          >
            {t`Bot keeps running in the cloud. You can stop it or delete its data in Bot settings.`}
          </Text>
        )}
        {checkRequired && (
          <Callout testID="delete-wallet-check-required" tone="warning" size="md" alert>
            {t`Confirm your backup first. You’ll be asked to pick a few parts of it from your written copy.`}
          </Callout>
        )}
        {checked && (
          <Text
            testID="delete-wallet-checked"
            className="font-normal text-body text-muted-foreground"
          >
            {t`Backup confirmed. You can delete the wallet now.`}
          </Text>
        )}
        {gate.kind === "blocked" && (
          <Text accessibilityRole="alert" className="font-normal text-body text-warning">
            {t`An order or other action is still being submitted. Try again once it finishes.`}
          </Text>
        )}
        {failed && (
          <FieldError testID="delete-wallet-error" size="lg">
            {t`Couldn’t delete the wallet. Try again.`}
          </FieldError>
        )}
      </FormScrollView>
      <BottomActionBar variant="stack">
        {checkRequired ? (
          <Button
            testID="delete-wallet-start-check"
            variant="primary"
            size="large"
            full
            onPress={onCheckRequired}
          >
            {t`Check my backup`}
          </Button>
        ) : (
          <Button
            loading={deleting}
            testID="delete-wallet-confirm"
            variant="sell"
            size="large"
            full
            disabled={gate.kind === "blocked"}
            onPress={remove}
          >
            {secret === "phrase" ? t`Remove recovery phrase` : t`Delete wallet`}
          </Button>
        )}
      </BottomActionBar>
    </>
  );
}
