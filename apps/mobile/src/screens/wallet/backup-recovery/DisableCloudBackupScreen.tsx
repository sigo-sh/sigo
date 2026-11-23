// 关闭 App 级云备份开关（SIGLA-1550 · ADR-0183 决策 1）：Backup & recovery 中枢的开关拨到关进这里。
// 先列出会因此失去云备份的条目（变为未备份 ⇒ 收款被锁；只剩手抄），勾选知情（二次确认）后才能关；
// 关闭 = 删除云端全部备份文件（含别的设备封的）与本机备份密钥，编排归 wallet `disableCloudBackup`。
// 云端失败（离线 / 未登录）⇒ 什么都没变，就地报原因、可重试。
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { shortenAddress } from "@sigla/shared-kernel";
import type { CloudBackupUnavailableReason } from "@sigla/wallet";

import { notify } from "../../../platform/feedback/feedback";
import { useCloudProviderLabel } from "../../../platform/key-vault/cloudBackupQueries";
import { localWalletCommands } from "../../../platform/key-vault/localWallets";
import {
  BottomActionBar,
  Button,
  Checkbox,
  FieldError,
  Header,
  IconHero,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
} from "../../../ui";
import { useAccountDisplayName } from "../../settings/account/useAccountDisplayName";
import { CLOUD_UNAVAILABLE_HINTS } from "../cloudUnavailableHints";
import { useRecoveryPhraseName } from "../recoveryPhraseName";
import { BackupEntrySub } from "./BackupEntryParts";
import { cloudBackupOffImpact, type CloudBackupOffEntry } from "./cloudBackupOffImpact";
import { useBackupOverview } from "./useBackupOverview";

type Failure =
  | { readonly kind: "unreachable" }
  | { readonly kind: "unavailable"; readonly reason: CloudBackupUnavailableReason }
  | { readonly kind: "unexpected" };

export function DisableCloudBackupScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const provider = useCloudProviderLabel();
  const overview = useBackupOverview();
  const [acknowledged, setAcknowledged] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);

  const header = <Header title={t`Turn off cloud backup`} />;
  if (overview === undefined) {
    return (
      <Screen surface="grouped">
        {header}
        <LoadingPanel fill />
      </Screen>
    );
  }

  const impact = cloudBackupOffImpact(overview);

  const turnOff = () => {
    if (!acknowledged || turningOff) return;
    setTurningOff(true);
    setFailure(undefined);
    localWalletCommands
      .disableCloudBackup()
      .then((result) => {
        if (result.ok) {
          notify(t({ message: `${provider} backup is off.` }), "success");
          router.back();
          return;
        }
        setFailure(
          result.reason === "cloudUnavailable"
            ? { kind: "unavailable", reason: result.unavailable }
            : { kind: "unreachable" },
        );
      })
      .catch(() => setFailure({ kind: "unexpected" }))
      .finally(() => setTurningOff(false));
  };

  return (
    <Screen surface="grouped">
      {header}
      <ScrollView className="flex-1" contentContainerClassName="gap-5 px-gutter pb-6 pt-4">
        <IconHero
          icon="cloud-offline-outline"
          tone="short"
          size="lg"
          align="start"
          title={t({ message: `Turn off ${provider} backup?` })}
        >
          {t({
            message: `This deletes your whole backup from ${provider}, including what your other devices added. New accounts won’t be backed up automatically.`,
          })}
        </IconHero>

        {impact.becomeUnbacked.length > 0 && (
          <ImpactGroup
            testID="cloud-backup-off-unbacked"
            title={t`Will no longer be backed up`}
            entries={impact.becomeUnbacked}
            note={t`You won’t be able to receive funds to these accounts until you back them up again.`}
          />
        )}
        {impact.keepManual.length > 0 && (
          <ImpactGroup
            testID="cloud-backup-off-manual"
            title={t`Still backed up by your written copy`}
            entries={impact.keepManual}
          />
        )}

        {failure !== undefined && (
          <FieldError testID="cloud-backup-off-error" size="lg">
            {failure.kind === "unavailable"
              ? i18n._(CLOUD_UNAVAILABLE_HINTS[failure.reason])
              : failure.kind === "unreachable"
                ? t({
                    message: `Couldn’t reach ${provider}. Check your connection and try again. Your backup is still on.`,
                  })
                : t`Couldn’t turn off cloud backup. Try again.`}
          </FieldError>
        )}

        <Pressable
          testID="cloud-backup-off-ack"
          accessibilityRole="checkbox"
          accessibilityState={{ checked: acknowledged }}
          onPress={() => setAcknowledged(!acknowledged)}
          className="flex-row items-start gap-2.5"
        >
          <View className="pt-0.5">
            <Checkbox checked={acknowledged} />
          </View>
          <Text className="font-normal flex-1 text-body leading-5 text-foreground">
            {impact.becomeUnbacked.length > 0
              ? t`I understand the accounts above won’t be backed up anymore.`
              : t({ message: `I understand my ${provider} backup will be deleted.` })}
          </Text>
        </Pressable>
      </ScrollView>
      <BottomActionBar variant="stack">
        <Button
          loading={turningOff}
          testID="cloud-backup-off-confirm"
          variant="sell"
          size="large"
          full
          disabled={!acknowledged}
          onPress={turnOff}
        >
          {t`Turn off and delete backup`}
        </Button>
      </BottomActionBar>
    </Screen>
  );
}

function ImpactGroup({
  testID,
  title,
  entries,
  note,
}: {
  readonly testID: string;
  readonly title: string;
  readonly entries: readonly CloudBackupOffEntry[];
  readonly note?: string;
}) {
  const phraseName = useRecoveryPhraseName();
  const displayNameOf = useAccountDisplayName();
  return (
    <View testID={testID}>
      <SettingsGroup title={title}>
        {entries.map((item) => (
          <SettingsRow
            key={item.entry.vaultId}
            testID={`${testID}-${item.entry.vaultId}`}
            label={
              item.kind === "phrase"
                ? phraseName(item.entry)
                : item.entry.account === undefined
                  ? shortenAddress(item.entry.vaultId)
                  : displayNameOf(item.entry.account)
            }
            sub={
              <BackupEntrySub
                count={item.kind === "phrase" ? item.entry.accountCount : undefined}
                backup={item.after}
              />
            }
          />
        ))}
      </SettingsGroup>
      {note !== undefined && (
        <Text className="font-normal px-1 pt-2 text-label leading-[18px] text-warning">{note}</Text>
      )}
    </View>
  );
}
