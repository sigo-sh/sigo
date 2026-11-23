// 打开 App 级 iCloud 备份开关（ADR-0183 · 稿 `backup.jsx` `CloudPasswordScreen`）：一个开关管本机全部条目。
// - `setup`（云端没有 Sigla 备份）：设一个备份密码（原生密码输入 view，≥ 9 字符 + zxcvbn ≥ 3，强度由原生 Rust 判）→
//   原生生成备份密钥 → 一次 user presence 读出本机全部助记词 / 私钥，连同元数据加密上传。
// - `join`（云端已有一套，来自别的设备 / 重置前）：输入那套的备份密码加入，沿用同一对备份密钥；错误密码与篡改同一句提示，无 oracle。
// - 密码从不进 JS：本屏只收强度档与布尔，提交时 view 交出一次性句柄（随即清空输入框）；句柄由 wallet 命令释放。
// - Sigla 不保存这个密码：忘了就打不开云端备份；`join` 形态给「Forgot password?」⇒ 重置（新密码重新备份本机全部，
//   解不开的旧条目删除，SIGLA-1552）。
// - 落点不可用（没登录 iCloud / Google）⇒ 引导面，不出密码框；提交时才发现不可用（如取消 Google Drive 授权）⇒ 同一句原因内联提示，留在本屏重试。
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";

import { classifyWalletError } from "@sigla/account/shell";
import type { CloudBackupUnavailableReason } from "@sigla/wallet";

import {
  passwordInputHeight,
  PasswordInputView,
  type PasswordInputState,
  type PasswordInputViewHandle,
} from "../../../modules/sigla-key-vault/src";
import {
  cloudBackupQueryKeys,
  cloudProviderLabel,
  useCloudBackupAvailability,
  useCloudBackupPlan,
} from "../../platform/key-vault/cloudBackupQueries";
import { localWalletCommands } from "../../platform/key-vault/localWallets";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { BottomActionBar, Button, FieldError, FormScrollView, LoadingPanel } from "../../ui";
import { ForgotPasswordLink } from "./backup-password/BackupPasswordParts";
import { backupAccountsSnapshot } from "./backupAccounts";
import { CLOUD_UNAVAILABLE_HINTS } from "./cloudUnavailableHints";
import { PasswordStrength } from "./PasswordStrength";

type Failure =
  | { readonly kind: "weakPassword" | "wrongPassword" | "unreachable" | "failed" }
  | { readonly kind: "unavailable"; readonly reason: CloudBackupUnavailableReason };

export function CloudBackupFlow({
  onDone,
}: {
  /** 开关已打开。 */
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const queryClient = useQueryClient();
  const availability = useCloudBackupAvailability();
  const plan = useCloudBackupPlan();
  const input = useRef<PasswordInputViewHandle | null>(null);
  const [state, setState] = useState<PasswordInputState>({ empty: true, valid: false });
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  if (
    (availability.data === undefined && !availability.isError) ||
    (availability.data?.available === true && plan.data === undefined && !plan.isError)
  ) {
    return <LoadingPanel fill />;
  }
  // 读不到可用性（原生异常）按「不支持」引导，可重试，不卡转圈
  if (availability.data === undefined || !availability.data.available) {
    return (
      <CloudUnavailableNotice
        reason={availability.data?.reason ?? "unsupported"}
        onRetry={() => void availability.refetch()}
      />
    );
  }
  // 读形态时云端不可用 / 读不到（含 Drive 授权被取消）：同一套引导，可重试
  if (plan.data === undefined || !plan.data.ok) {
    return plan.data?.ok === false && plan.data.reason === "cloudUnavailable" ? (
      <CloudUnavailableNotice reason={plan.data.unavailable} onRetry={() => void plan.refetch()} />
    ) : (
      <View testID="cloud-backup-unreachable" className="flex-1 gap-3 p-gutter">
        <Text className="font-normal text-body leading-5 text-muted-foreground">
          {t`Couldn’t reach the cloud. Check your connection and try again.`}
        </Text>
        <Button variant="ghost" size="large" full onPress={() => void plan.refetch()}>
          {t`Try again`}
        </Button>
      </View>
    );
  }
  const provider = cloudProviderLabel(availability.data.provider);
  const { mode } = plan.data;
  const count = plan.data.localWallets;

  const submit = async () => {
    const field = input.current;
    if (field === null) return;
    const handle = await field.stage();
    // 账户名 / 隐藏状态取提交这一刻的已保存账户列表
    const result = await localWalletCommands.enableCloudBackup(handle, backupAccountsSnapshot());
    if (result.ok) {
      await queryClient.invalidateQueries({ queryKey: cloudBackupQueryKeys.listing });
      onDone();
      return;
    }
    setFailure(
      result.reason === "cloudUnavailable"
        ? { kind: "unavailable", reason: result.unavailable }
        : {
            kind:
              result.reason === "weakPassword"
                ? "weakPassword"
                : result.reason === "wrongPassword"
                  ? "wrongPassword"
                  : "unreachable",
          },
    );
  };

  const turnOn = () => {
    if (submitting || !state.valid) return;
    setSubmitting(true);
    setFailure(null);
    submit()
      .catch((error: unknown) => {
        // 用户在系统认证面上取消：什么都没变（密码框已清空，重输即可）。
        if (classifyWalletError(error) !== "userRejected") setFailure({ kind: "failed" });
      })
      .finally(() => setSubmitting(false));
  };

  return (
    <>
      <FormScrollView className="flex-1" contentContainerClassName="gap-4 p-gutter">
        <Text accessibilityRole="header" className="text-headline font-bold text-foreground">
          {t({ message: `Back up to ${provider}` })}
        </Text>
        <Text
          testID="cloud-backup-lead"
          className="font-normal text-body leading-5 text-muted-foreground"
        >
          {mode === "setup"
            ? t`Set a password to encrypt your backup. Sigla encrypts everything on this device before uploading — without the password, nobody (including Sigla) can open it.`
            : t({
                message: `We found a Sigla backup in your ${provider}. Enter its backup password to add this device to it.`,
              })}
        </Text>
        <Text testID="cloud-backup-count" className="font-normal text-body text-muted-foreground">
          <Plural
            value={count}
            _0="Nothing on this device to upload yet."
            one="# item on this device will be uploaded: recovery phrases and private keys. You’ll confirm once."
            other="# items on this device will be uploaded: recovery phrases and private keys. You’ll confirm once."
          />
        </Text>
        <PasswordInputView
          testID="cloud-backup-password"
          ref={input}
          mode={mode === "setup" ? "create" : "enter"}
          placeholder={t`Backup password`}
          confirmPlaceholder={t`Confirm password`}
          textColor={colors.foreground}
          placeholderColor={colors.text3}
          surfaceColor={colors.fill2}
          onPasswordState={(event) => setState(event.nativeEvent)}
          style={{ height: passwordInputHeight(mode === "setup" ? "create" : "enter") }}
        />
        {mode === "join" && <ForgotPasswordLink />}
        {mode === "setup" && (
          <>
            <PasswordStrength state={state} />
            <View testID="cloud-backup-warning" className="rounded-card bg-fill-2 p-3.5">
              <Text className="font-normal text-body leading-5 text-foreground">
                {t`Sigla doesn’t store this password and can’t reset it. If you forget it, the backup can’t be used.`}
              </Text>
            </View>
          </>
        )}
        {failure !== null && (
          <FieldError testID="cloud-backup-error" size="lg">
            {failure.kind === "weakPassword"
              ? t`This password is too weak. Choose a longer, less common one.`
              : failure.kind === "wrongPassword"
                ? t`Incorrect password. Check it and try again.`
                : failure.kind === "unavailable"
                  ? i18n._(CLOUD_UNAVAILABLE_HINTS[failure.reason])
                  : failure.kind === "unreachable"
                    ? t`Couldn’t reach the cloud. Check your connection and try again.`
                    : t`Couldn’t turn on the backup. Enter the password again and retry.`}
          </FieldError>
        )}
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button
          loading={submitting}
          testID="cloud-backup-submit"
          variant="primary"
          size="large"
          full
          disabled={!state.valid}
          onPress={turnOn}
        >
          {t`Turn on backup`}
        </Button>
      </BottomActionBar>
    </>
  );
}

export function CloudUnavailableNotice({
  reason,
  onRetry,
}: {
  readonly reason: CloudBackupUnavailableReason;
  readonly onRetry: () => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <>
      <View testID="cloud-backup-unavailable" className="flex-1 gap-3 p-gutter">
        <Text accessibilityRole="header" className="text-title font-bold text-foreground">
          {t`Cloud backup isn’t available`}
        </Text>
        <Text className="font-normal text-body leading-5 text-muted-foreground">
          {i18n._(CLOUD_UNAVAILABLE_HINTS[reason])}
        </Text>
      </View>
      <BottomActionBar variant="stack">
        <Button testID="cloud-backup-retry" variant="ghost" size="large" full onPress={onRetry}>
          {t`Try again`}
        </Button>
      </BottomActionBar>
    </>
  );
}
