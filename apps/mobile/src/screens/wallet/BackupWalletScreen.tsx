// 备份本地钱包（ADR-0177，SIGLA-1483 · 原型场景 ①②）：备份选择 → 手抄（原生助记词 view）→ 随机 3 词抽查 → `manualVerified`。
// 导入私钥钱包（SIGLA-1485）同一流程：抄的是私钥（16 格 × 4 位十六进制），抽查 3 格。手抄流程本体见 `ManualBackupFlow`。
//
// - 资金入口硬门：钱包未备份（`walletBackupStatusOf().backedUp` 为假）时收款屏把人弹回这里（`?next=receive`，备份完回到收款屏）；「稍后」只回去浏览。
// - 助记词只在原生 view 里出现：本屏只拿备份会话 id（读 seed 过一次 user presence），展示与抽查都凭 id 在原生侧取词，
//   截屏 / 录屏只得空白、无复制入口。会话随本屏卸载结束（原生清零）。
// - 抽查失败回到助记词页重抄，状态仍 `unbacked`（不假绿）；同一会话内重来不再弹认证。
// - 加密云备份（ADR-0183）：云备份是 App 级开关。开关没开 ⇒ 选项进 `CloudBackupFlow` 打开它（本机全部条目一起上传，含本钱包）；
//   开着 ⇒ 不要密码，一次 user presence 把本钱包补进同一套备份。两条腿状态逐条展示；只有一条时软提示「再加一种」，不打断。
//   进屏先核对一次云端清单（云端文件被删 ⇒ 状态回退，这里展示的就是回退后的）。
// - 完成落点（SIGLA-1567）：`next=receive` 回收款；`returnTo=previous`（Backup & recovery / 账户详情等）仍 back；
//   否则（新建 / 导入经 Add account）dismissTo 账户列表。
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { classifyWalletError } from "@sigla/account/shell";
import type { BackUpWalletResult, LocalWallet } from "@sigla/wallet";
import { walletBackupStatusOf } from "@sigla/wallet/shell";

import {
  beginBackupSession,
  beginKeyExportSession,
  localWalletCommands,
  reconcileCloudBackups,
  useCloudBackupSettings,
  useLocalWallets,
} from "../../platform/key-vault/localWallets";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import {
  BottomActionBar,
  Button,
  FieldError,
  FormScrollView,
  Header,
  Icon,
  IconHero,
  LoadingPanel,
  Screen,
  Spinner,
} from "../../ui";
import { backupAccountsSnapshot } from "./backupAccounts";
import { CloudBackupFlow } from "./CloudBackupFlow";
import { CLOUD_UNAVAILABLE_HINTS } from "./cloudUnavailableHints";
import { leaveAfterAccountFlow } from "./leaveAfterAccountFlow";
import { ManualBackupFlow } from "./ManualBackupFlow";

type Step =
  | { readonly kind: "choice" }
  | { readonly kind: "manual" }
  | { readonly kind: "cloud" }
  | { readonly kind: "done"; readonly leg: "manual" | "cloud" };

export function BackupWalletScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { vaultId, next, returnTo } = useLocalSearchParams<{
    vaultId?: string;
    next?: string;
    returnTo?: string;
  }>();
  const wallets = useLocalWallets();
  const cloudBackup = useCloudBackupSettings();
  const wallet = wallets?.find((candidate) => candidate.vaultId === vaultId?.toLowerCase());
  const walletBackup = walletBackupStatusOf(wallet);
  const [step, setStep] = useState<Step>({ kind: "choice" });
  // 从收款硬门弹来的：备份完回到收款屏（它自己再判一次门）；「稍后」退回收款浏览。
  // 其余：Add account 路径默认到账户列表；Backup & recovery 等入口传 returnTo=previous 仍 back。
  const leave = () => {
    if (next === "receive") router.back();
    else leaveAfterAccountFlow(router, returnTo);
  };
  const finish = () => {
    if (next === "receive") router.replace("/receive");
    else leaveAfterAccountFlow(router, returnTo);
  };

  const header = <Header title={t`Back up wallet`} />;

  // 同步外部系统（云端清单）：进屏核对一次，展示的状态不撒谎。
  useEffect(() => {
    void reconcileCloudBackups();
  }, []);

  if (wallets === undefined || cloudBackup === undefined) {
    return (
      <Screen surface="plain">
        {header}
        <LoadingPanel fill />
      </Screen>
    );
  }
  if (wallet === undefined) {
    return (
      <Screen surface="plain">
        {header}
        <Text
          testID="backup-wallet-missing"
          className="font-normal p-gutter text-body text-muted-foreground"
        >
          {t`This wallet isn’t on this device.`}
        </Text>
      </Screen>
    );
  }

  switch (step.kind) {
    case "choice":
      return (
        <Screen surface="plain">
          {header}
          <BackupChoice
            wallet={wallet}
            cloudBackupOn={cloudBackup.enabled}
            onManual={() => setStep({ kind: "manual" })}
            // 开关没开 ⇒ 去打开（全部条目一起上传）；开着 ⇒ 就地补进备份
            onCloud={() => setStep({ kind: "cloud" })}
            onCloudUploaded={() => setStep({ kind: "done", leg: "cloud" })}
            onLater={leave}
          />
        </Screen>
      );
    case "manual":
      return (
        <Screen surface="plain">
          {header}
          <ManualBackupFlow
            secret={wallet.kind === "seed" ? "phrase" : "privateKey"}
            openSession={() =>
              wallet.kind === "seed"
                ? beginBackupSession(wallet.vaultId)
                : beginKeyExportSession(wallet.vaultId)
            }
            onVerified={async () => {
              const recorded = await localWalletCommands.recordManualBackupVerified(wallet.vaultId);
              if (!recorded.ok) throw new Error(recorded.reason);
              setStep({ kind: "done", leg: "manual" });
            }}
          />
        </Screen>
      );
    case "cloud":
      return (
        <Screen surface="plain">
          {header}
          <CloudBackupFlow onDone={() => setStep({ kind: "done", leg: "cloud" })} />
        </Screen>
      );
    case "done":
      return (
        <Screen surface="plain">
          {header}
          <BackupDone
            secret={wallet.kind === "seed" ? "phrase" : "privateKey"}
            leg={step.leg}
            onAddAnother={
              walletBackup.manual && walletBackup.cloud
                ? undefined
                : () => setStep({ kind: "choice" })
            }
            onContinue={finish}
          />
        </Screen>
      );
  }
}

type UploadFailure = Exclude<BackUpWalletResult, { ok: true }> | { readonly reason: "failed" };

function BackupChoice({
  wallet,
  cloudBackupOn,
  onManual,
  onCloud,
  onCloudUploaded,
  onLater,
}: {
  readonly wallet: LocalWallet;
  readonly cloudBackupOn: boolean;
  readonly onManual: () => void;
  readonly onCloud: () => void;
  readonly onCloudUploaded: () => void;
  readonly onLater: () => void;
}) {
  const { t, i18n } = useLingui();
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  const { backedUp, manual, cloud } = walletBackupStatusOf(wallet);
  const secret = wallet.kind === "seed" ? "phrase" : "privateKey";

  const uploadToCloud = () => {
    if (uploading) return;
    setUploading(true);
    setFailure(null);
    localWalletCommands
      .backUpWalletToCloud(wallet.vaultId, backupAccountsSnapshot().accountOf)
      .then((result) => {
        if (result.ok) onCloudUploaded();
        // 开关记着开、本机备份密钥却不在（Keychain 被系统清过）⇒ 重新打开开关
        else if (result.reason === "cloudBackupOff") onCloud();
        else setFailure(result);
      })
      .catch((error: unknown) => {
        // 用户在系统认证面上取消：什么都没变。
        if (classifyWalletError(error) !== "userRejected") setFailure({ reason: "failed" });
      })
      .finally(() => setUploading(false));
  };

  return (
    <>
      <FormScrollView className="flex-1" contentContainerClassName="gap-4 p-gutter">
        <Text accessibilityRole="header" className="text-headline font-bold text-foreground">
          {t`Back up your wallet`}
        </Text>
        <Text className="font-normal text-body leading-5 text-muted-foreground">
          {secret === "phrase"
            ? backedUp
              ? t`Your recovery phrase is backed up. You can write it down again at any time.`
              : t`Back up your recovery phrase before you receive funds. If you lose this device, it’s the only way to restore your wallet.`
            : backedUp
              ? t`Your private key is backed up. You can write it down again at any time.`
              : t`Back up your private key before you receive funds. This device may hold the only copy of it.`}
        </Text>
        <View className="gap-[10px]">
          <BackupOption
            testID="backup-option-manual"
            icon="document-text-outline"
            title={secret === "phrase" ? t`Write down recovery phrase` : t`Write down private key`}
            detail={t`Shown on a protected screen: no screenshots, no copying.`}
            done={manual}
            onPress={onManual}
          />
          <BackupOption
            testID="backup-option-cloud"
            icon="cloud-outline"
            title={t`Encrypted cloud backup`}
            detail={
              cloudBackupOn
                ? t`Add this wallet to your cloud backup. No password needed.`
                : t`Turns on cloud backup for every account on this device, encrypted with your backup password.`
            }
            done={cloud}
            busy={uploading}
            onPress={cloudBackupOn ? uploadToCloud : onCloud}
          />
        </View>
        {failure !== null && (
          <FieldError testID="backup-cloud-error" size="lg">
            {failure.reason === "cloudUnavailable"
              ? i18n._(CLOUD_UNAVAILABLE_HINTS[failure.unavailable])
              : failure.reason === "cloudUnreachable"
                ? t`Couldn’t reach the cloud. Check your connection and try again.`
                : t`Couldn’t back up the wallet. Try again.`}
          </FieldError>
        )}
        {backedUp && !(manual && cloud) && (
          <Text
            testID="backup-add-another"
            className="font-normal text-body leading-5 text-muted-foreground"
          >
            {t`Tip: add a second kind of backup, so losing one doesn’t lock you out.`}
          </Text>
        )}
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button testID="backup-later" variant="ghost" size="large" full onPress={onLater}>
          {backedUp ? t`Done` : t`Later (browse only, can’t receive funds)`}
        </Button>
      </BottomActionBar>
    </>
  );
}

function BackupOption({
  testID,
  icon,
  title,
  detail,
  onPress,
  done,
  busy = false,
}: {
  readonly testID: string;
  readonly icon: "document-text-outline" | "cloud-outline";
  readonly title: string;
  readonly detail: string;
  readonly onPress: () => void;
  /** 这条备份腿已完成（仍可重做：重抄 / 重新上传）。 */
  readonly done: boolean;
  /** 正在就地完成这条腿（上传中）：不可再点。 */
  readonly busy?: boolean;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ checked: done, busy }}
      disabled={busy}
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-card bg-fill-2 p-[14px]"
    >
      <Icon name={icon} size={20} color={colors.foreground} />
      <View className="min-w-0 flex-1">
        <Text className="text-title font-bold text-foreground">{title}</Text>
        <Text className="font-normal mt-0.5 text-label text-muted-foreground">{detail}</Text>
      </View>
      {busy ? (
        <Spinner />
      ) : done ? (
        <Text testID={`${testID}-done`} className="text-label font-semibold text-long">
          {t`Done`}
        </Text>
      ) : (
        <Icon name="chevron-forward" size={15} color={colors.text3} />
      )}
    </Pressable>
  );
}

function BackupDone({
  secret,
  leg,
  onAddAnother,
  onContinue,
}: {
  readonly secret: "phrase" | "privateKey";
  readonly leg: "manual" | "cloud";
  /** 还差另一条腿时给（软提示，不强制）。 */
  readonly onAddAnother: (() => void) | undefined;
  readonly onContinue: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <View testID="backup-done" className="flex-1 justify-center p-6">
        <IconHero icon="checkmark" tone="long" size="lg" title={t`Wallet backed up`}>
          {leg === "cloud"
            ? t`You can now receive funds. To restore on a new device, you’ll need your backup password.`
            : secret === "phrase"
              ? t`You can now receive funds. Keep your recovery phrase safe — it’s the only way to restore this wallet.`
              : t`You can now receive funds. Keep your private key safe — it’s the only way to restore this wallet.`}
        </IconHero>
      </View>
      <BottomActionBar variant="stack">
        {onAddAnother !== undefined && (
          <Button
            testID="backup-add-second"
            variant="ghost"
            size="large"
            full
            onPress={onAddAnother}
          >
            {t`Add another backup`}
          </Button>
        )}
        <Button testID="backup-continue" variant="primary" size="large" full onPress={onContinue}>
          {t`Continue`}
        </Button>
      </BottomActionBar>
    </>
  );
}
