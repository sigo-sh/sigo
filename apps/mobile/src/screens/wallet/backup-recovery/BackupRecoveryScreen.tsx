// Backup & recovery 中枢（SIGLA-1548，ADR-0182 · 稿 `backup.jsx` `BackupRecoveryScreen`）——备份与助记词管理的唯一入口
// （Preferences → Backup & recovery）：顶部备份状态，下面 App 级云备份开关（ADR-0183）、逐粒助记词（进助记词详情）、
// 逐把导入私钥（进账户详情：它的备份 / 导出 / 移除留在那里），最底重置钱包。
// - 云备份开关关着 ⇒ 打开它进 `/wallet/cloud-backup`（设 / 输备份密码，本机全部条目一次上传）；状态卡有风险时同样给
//   「Turn on … backup」。开着时拨到关进 `/wallet/cloud-backup-off`（先列出会变为未备份的条目、勾选知情后才删，SIGLA-1550）。
// - 开关开着：「Verify backup password」（距上次验证满 90 天亮提醒点，副行给上次验证日期）与「Change backup password」
//   （SIGLA-1552，ADR-0183 决策 5）；忘记密码的重置从这两屏的「Forgot password?」进。
// - 风险条目逐行标点、点进去就地处理。
// - 进屏核对一次云端清单（同步外部系统）：云端文件被删 ⇒ 状态如实回退；读不到不回退。
import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { shortenAddress } from "@sigla/shared-kernel";
import type { CloudBackupSettings } from "@sigla/wallet";
import { backupPasswordCheckDue } from "@sigla/wallet/shell";

import { useCloudProviderLabel } from "../../../platform/key-vault/cloudBackupQueries";
import {
  reconcileCloudBackups,
  useCloudBackupSettings,
} from "../../../platform/key-vault/localWallets";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Button,
  Card,
  Header,
  Icon,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  Toggle,
} from "../../../ui";
import { useAccountDisplayName } from "../../settings/account/useAccountDisplayName";
import { useRecoveryPhraseName } from "../recoveryPhraseName";
import { AccountCountLabel, BackupEntrySub } from "./BackupEntryParts";
import type { BackupOverview } from "./backupOverview";
import { useBackupOverview } from "./useBackupOverview";

export function BackupRecoveryScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const overview = useBackupOverview();
  const cloudBackup = useCloudBackupSettings();
  const provider = useCloudProviderLabel();

  useEffect(() => {
    void reconcileCloudBackups();
  }, []);

  return (
    <Screen surface="grouped">
      <Header title={t`Backup & recovery`} border={false} />
      {overview === undefined || cloudBackup === undefined ? (
        <LoadingPanel fill />
      ) : (
        <ScrollView contentContainerClassName="gap-6 px-gutter pb-8 pt-1">
          <StatusCard
            overview={overview}
            cloudBackupOn={cloudBackup.enabled}
            provider={provider}
            onTurnOn={() => router.push("/wallet/cloud-backup")}
          />
          <CloudSection
            settings={cloudBackup}
            provider={provider}
            onTurnOn={() => router.push("/wallet/cloud-backup")}
            onTurnOff={() => router.push("/wallet/cloud-backup-off")}
          />
          <PhraseSection overview={overview} />
          <KeySection overview={overview} />
          <View className="gap-2">
            <Button
              testID="backup-recovery-reset"
              variant="destructive"
              size="large"
              full
              onPress={() => router.push("/wallet/reset")}
            >
              {t`Reset wallet`}
            </Button>
            <Text className="font-normal px-1 text-label text-muted-foreground">
              {t`Removes all accounts from this device. Cloud backups are kept.`}
            </Text>
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}

function StatusCard({
  overview,
  cloudBackupOn,
  provider,
  onTurnOn,
}: {
  readonly overview: BackupOverview;
  readonly cloudBackupOn: boolean;
  readonly provider: string;
  readonly onTurnOn: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const safe = overview.status !== "atRisk";
  const title = {
    backedUp: cloudBackupOn ? t({ message: `Backed up to ${provider}` }) : t`Backed up`,
    atRisk: t`Not backed up`,
    nothingToBackUp: t`Nothing to back up`,
  }[overview.status];
  const updated =
    overview.lastBackupAt === undefined
      ? undefined
      : i18n.date(new Date(overview.lastBackupAt), { dateStyle: "medium" });

  return (
    <Card>
      <View testID="backup-recovery-status" className="flex-row items-center gap-3">
        <View
          className={`h-[36px] w-[36px] items-center justify-center rounded-full ${safe ? "bg-long-wash" : "bg-warning/15"}`}
        >
          <Icon
            name={safe ? "checkmark" : "alert"}
            size={22}
            color={safe ? colors.long : colors.warning}
          />
        </View>
        <View className="min-w-0 flex-1">
          <Text
            testID="backup-recovery-status-title"
            className="text-title font-bold text-foreground"
          >
            {title}
          </Text>
          <Text
            testID="backup-recovery-status-sub"
            className="font-normal mt-0.5 text-body text-muted-foreground"
          >
            {overview.status === "atRisk" ? (
              overview.atRiskAccounts > 0 && (
                <AccountCountLabel count={overview.atRiskAccounts} atRisk />
              )
            ) : overview.status === "backedUp" ? (
              <>
                <AccountCountLabel
                  count={overview.signingAccounts}
                  includesHidden={overview.hasHiddenSigningAccounts}
                />
                {updated !== undefined &&
                  ` · ${i18n._(
                    msg({
                      message: `Updated ${ph({ date: updated })}`,
                      comment: "Backup & recovery status line: when the newest backup was made.",
                    }),
                  )}`}
              </>
            ) : (
              t`Watched addresses don’t need a backup.`
            )}
          </Text>
        </View>
      </View>
      {overview.status === "atRisk" && (
        <Text className="font-normal mt-3.5 text-body leading-5 text-muted-foreground">
          {t`If you lose this phone or delete the app, you won’t be able to get these accounts back. Back up each item marked below.`}
        </Text>
      )}
      {overview.status === "atRisk" && !cloudBackupOn && (
        <View className="mt-4">
          <Button
            testID="backup-recovery-turn-on"
            variant="primary"
            size="regular"
            full
            onPress={onTurnOn}
          >
            {t({ message: `Turn on ${provider} backup` })}
          </Button>
        </View>
      )}
    </Card>
  );
}

function PhraseSection({ overview }: { readonly overview: BackupOverview }) {
  const { t } = useLingui();
  const phraseName = useRecoveryPhraseName();
  const router = useRouter();
  if (overview.phrases.length === 0) return null;
  return (
    <SettingsGroup title={overview.phrases.length === 1 ? t`Recovery phrase` : t`Recovery phrases`}>
      {overview.phrases.map((phrase) => (
        <SettingsRow
          key={phrase.vaultId}
          testID={`backup-recovery-phrase-${phrase.vaultId}`}
          label={phraseName(phrase)}
          sub={<BackupEntrySub count={phrase.accountCount} backup={phrase.backup} />}
          chevron
          trailingDot={phrase.atRisk}
          onPress={() =>
            router.push({
              pathname: "/wallet/recovery-phrase",
              params: { vaultId: phrase.vaultId },
            })
          }
        />
      ))}
    </SettingsGroup>
  );
}

function KeySection({ overview }: { readonly overview: BackupOverview }) {
  const { t } = useLingui();
  const router = useRouter();
  const displayNameOf = useAccountDisplayName();
  if (overview.keys.length === 0) return null;
  return (
    <SettingsGroup title={overview.keys.length === 1 ? t`Private key` : t`Private keys`}>
      {overview.keys.map((key) => (
        <SettingsRow
          key={key.vaultId}
          testID={`backup-recovery-key-${key.vaultId}`}
          label={
            key.account === undefined ? shortenAddress(key.vaultId) : displayNameOf(key.account)
          }
          sub={<BackupEntrySub backup={key.backup} />}
          chevron
          trailingDot={key.atRisk}
          onPress={() =>
            router.push({
              pathname: "/account-detail",
              params: { address: key.account?.address ?? key.vaultId },
            })
          }
        />
      ))}
    </SettingsGroup>
  );
}

function CloudSection({
  settings,
  provider,
  onTurnOn,
  onTurnOff,
}: {
  readonly settings: CloudBackupSettings;
  readonly provider: string;
  readonly onTurnOn: () => void;
  readonly onTurnOff: () => void;
}) {
  const { t } = useLingui();
  const router = useRouter();
  // 进屏那一刻判一次提醒点（不随秒走；验证完回到本屏时设置变了即重判）
  const [now] = useState(Date.now);
  const checkDue = backupPasswordCheckDue(settings, now);
  const on = settings.enabled;
  const label = t({ message: `Back up to ${provider}` });
  return (
    <View>
      <SettingsGroup title={t`Cloud backup`}>
        <SettingsRow
          testID="backup-recovery-cloud"
          label={label}
          sub={t`All accounts, including new ones`}
          control={
            <Toggle
              testID="backup-recovery-cloud-toggle"
              on={on}
              accessibilityLabel={label}
              // 拨动只进流程，不直接改状态：开关跟着落盘的设置走
              onChange={(next) => (next ? onTurnOn() : onTurnOff())}
            />
          }
        />
        {on && (
          <>
            <VerifyPasswordRow
              checkDue={checkDue}
              verifiedAt={settings.passwordVerifiedAt}
              onPress={() => router.push("/wallet/verify-backup-password")}
            />
            <SettingsRow
              testID="backup-recovery-change-password"
              label={t`Change backup password`}
              chevron
              onPress={() => router.push("/wallet/change-backup-password")}
            />
          </>
        )}
      </SettingsGroup>
      <Text className="font-normal px-1 pt-2 text-label text-muted-foreground">
        {t`Includes every recovery phrase and private key on this device. Sigla encrypts them on this device before uploading, so no one can open the backup without your password, including Sigla.`}
      </Text>
    </View>
  );
}

/** 「Verify backup password」：满 90 天亮提醒点、副行提示去验证；否则副行给上次验证日期。 */
function VerifyPasswordRow({
  checkDue,
  verifiedAt,
  onPress,
}: {
  readonly checkDue: boolean;
  readonly verifiedAt: number | undefined;
  readonly onPress: () => void;
}) {
  const { t, i18n } = useLingui();
  const date =
    verifiedAt === undefined ? undefined : i18n.date(new Date(verifiedAt), { dateStyle: "medium" });
  const sub =
    checkDue || date === undefined
      ? t`Make sure you can still restore`
      : i18n._(
          msg({
            message: `Last verified ${ph({ date })}`,
            comment: "Backup & recovery: when the backup password was last verified.",
          }),
        );
  return (
    <SettingsRow
      testID="backup-recovery-verify-password"
      label={t`Verify backup password`}
      sub={sub}
      chevron
      trailingDot={checkDue}
      onPress={onPress}
    />
  );
}
