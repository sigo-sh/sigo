// 忘记备份密码 ⇒ 重置（ADR-0183 决策 5）：验证 / 修改密码页与加入既有备份页的「Forgot password?」进这里（稿无此屏，按 spec
// 用户故事 67 补）。设一个新密码 → 原生生成新的一套备份密钥 → 一次 user presence 把本机全部条目重封上传 → 先覆盖、后删
// 仅云端有且新密码解不开的旧文件。
// - 会删掉的条目（云端那套里本机没有的助记词 / 私钥）在提交前数给用户看，勾选知情后才能重置；清单读不到就只说
//   「不在本机的会被删除」。
// - 取消认证 / 上传中断：云端一个文件都不先删，旧密钥文件仍在（就地提示、可重试）。
// - 开关关着（加入既有备份时忘了密码）也可用：重置成功即开关置开。
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";

import { classifyWalletError } from "@sigla/account/shell";
import { cloudOnlyBackupCountOf } from "@sigla/wallet/shell";

import {
  passwordInputHeight,
  PasswordInputView,
  type PasswordInputState,
  type PasswordInputViewHandle,
} from "../../../../modules/sigla-key-vault/src";
import {
  cloudBackupQueryKeys,
  useCloudBackupListing,
  useCloudProviderLabel,
} from "../../../platform/key-vault/cloudBackupQueries";
import { localWalletCommands, useLocalWallets } from "../../../platform/key-vault/localWallets";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { BottomActionBar, Button, Checkbox, FormScrollView, Header, Screen } from "../../../ui";
import { backupAccountsSnapshot } from "../backupAccounts";
import { PasswordStrength } from "../PasswordStrength";
import { backupPasswordFailureOf, type BackupPasswordFailure } from "./backupPasswordFailure";
import { BackupPasswordDone, BackupPasswordError } from "./BackupPasswordParts";

export function ResetBackupPasswordScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const queryClient = useQueryClient();
  const provider = useCloudProviderLabel();
  const listing = useCloudBackupListing();
  const wallets = useLocalWallets();
  const input = useRef<PasswordInputViewHandle | null>(null);
  const [state, setState] = useState<PasswordInputState>({ empty: true, valid: false });
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<BackupPasswordFailure | null>(null);
  // 重新输入即撤掉上一次的失败提示；提交时原生清空输入框发的空状态不算（免得盖掉刚回来的失败）
  const onInput = (set: (next: PasswordInputState) => void, next: PasswordInputState) => {
    set(next);
    if (!next.empty) setFailure(null);
  };
  const [reset, setReset] = useState(false);
  const ready = state.valid && acknowledged;

  // 清单或本机钱包还没读到 ⇒ 不报数，只给通用的那句
  const removed = cloudOnlyBackupCountOf(
    listing.data?.ok === true ? listing.data.listing : undefined,
    wallets?.map((wallet) => wallet.vaultId),
  );

  const submit = async () => {
    const field = input.current;
    if (field === null) return;
    const handle = await field.stage();
    // 账户名 / 隐藏状态取提交这一刻的已保存账户列表
    const result = await localWalletCommands.resetBackupPassword(handle, backupAccountsSnapshot());
    if (!result.ok) {
      setFailure(backupPasswordFailureOf(result));
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: cloudBackupQueryKeys.listing }),
      queryClient.invalidateQueries({ queryKey: cloudBackupQueryKeys.plan }),
    ]);
    setReset(true);
  };

  const resetPassword = () => {
    if (submitting || !ready) return;
    setSubmitting(true);
    setFailure(null);
    submit()
      .catch((error: unknown) => {
        // 认证面上取消：什么都没变（云端一个文件都没删），重输即可
        if (classifyWalletError(error) !== "userRejected") setFailure({ kind: "failed" });
      })
      .finally(() => setSubmitting(false));
  };

  return (
    <Screen surface="plain" underHeader>
      <Header title={t`Reset backup password`} />
      {reset ? (
        <BackupPasswordDone
          testID="reset-backup-password-done"
          title={t`Backup password reset`}
          body={t({
            message: `Everything on this device is backed up to ${provider} with the new password. You’ll need it to restore on a new phone.`,
          })}
          onDone={router.back}
        />
      ) : (
        <>
          <FormScrollView
            contentInsetAdjustmentBehavior="automatic"
            className="flex-1"
            contentContainerClassName="gap-4 p-gutter"
          >
            <Text className="font-normal text-body leading-5 text-muted-foreground">
              {t`Sigla can’t recover your old password. Set a new one, and everything on this device will be backed up again with it. You’ll confirm once.`}
            </Text>
            <View testID="reset-backup-password-warning" className="rounded-card bg-fill-2 p-3.5">
              <Text className="font-normal text-body leading-5 text-foreground">
                {removed === undefined ? (
                  t({
                    message: `Anything in your ${provider} backup that isn’t on this device can’t be opened with the new password and will be deleted.`,
                  })
                ) : removed === 0 ? (
                  t({
                    message: `Everything in your ${provider} backup is on this device. Nothing will be lost.`,
                  })
                ) : (
                  <Plural
                    value={removed}
                    one="# item in your backup isn’t on this device. It can’t be opened with the new password and will be deleted."
                    other="# items in your backup aren’t on this device. They can’t be opened with the new password and will be deleted."
                  />
                )}
              </Text>
            </View>
            <PasswordInputView
              testID="reset-backup-password-input"
              ref={input}
              mode="create"
              placeholder={t`New password`}
              confirmPlaceholder={t`Confirm password`}
              textColor={colors.foreground}
              placeholderColor={colors.text3}
              surfaceColor={colors.fill2}
              onPasswordState={(event) => onInput(setState, event.nativeEvent)}
              style={{ height: passwordInputHeight("create") }}
            />
            <PasswordStrength state={state} />
            <Pressable
              testID="reset-backup-password-ack"
              accessibilityRole="checkbox"
              accessibilityState={{ checked: acknowledged }}
              onPress={() => setAcknowledged(!acknowledged)}
              className="flex-row items-start gap-2.5"
            >
              <View className="pt-0.5">
                <Checkbox checked={acknowledged} />
              </View>
              <Text className="font-normal flex-1 text-body leading-5 text-foreground">
                {t`I understand the old password stops working, and Sigla can’t reset the new one for me.`}
              </Text>
            </Pressable>
            {failure !== null && <BackupPasswordError failure={failure} />}
          </FormScrollView>
          <BottomActionBar variant="stack">
            <Button
              loading={submitting}
              testID="reset-backup-password-submit"
              variant="primary"
              size="large"
              full
              disabled={!ready}
              onPress={resetPassword}
            >
              {t`Reset password`}
            </Button>
          </BottomActionBar>
        </>
      )}
    </Screen>
  );
}
