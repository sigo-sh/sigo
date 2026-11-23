// 修改备份密码（ADR-0183 决策 5 · 稿 `backup.jsx` `CloudPasswordScreen` mode=change）：Backup & recovery 中枢的
// 「Change backup password」进这里。用新密码重封云端密钥文件，条目不动（不重传、不弹认证），别的设备照常可用；成功同样刷新
// 验证时间。
// - 稿只有「新密码 + 确认」两框；但加密私钥本机不留（ADR-0183 决策 2），重封必须先用当前密码解开密钥文件——安全条文胜出，
//   多一个「当前密码」框。忘了当前密码走「Forgot password?」重置。
// - 新密码策略同开开关（≥ 9 字符 + zxcvbn ≥ 3，原生判）；两个句柄由 wallet 命令释放。
import { useRef, useState } from "react";
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { classifyWalletError } from "@sigla/account/shell";

import {
  passwordInputHeight,
  PasswordInputView,
  type PasswordInputState,
  type PasswordInputViewHandle,
} from "../../../../modules/sigla-key-vault/src";
import { localWalletCommands } from "../../../platform/key-vault/localWallets";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { BottomActionBar, Button, FormScrollView, Header, Screen } from "../../../ui";
import { PasswordStrength } from "../PasswordStrength";
import { backupPasswordFailureOf, type BackupPasswordFailure } from "./backupPasswordFailure";
import { BackupPasswordDone, BackupPasswordError, ForgotPasswordLink } from "./BackupPasswordParts";

const EMPTY: PasswordInputState = { empty: true, valid: false };

export function ChangeBackupPasswordScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const currentInput = useRef<PasswordInputViewHandle | null>(null);
  const nextInput = useRef<PasswordInputViewHandle | null>(null);
  const [current, setCurrent] = useState<PasswordInputState>(EMPTY);
  const [next, setNext] = useState<PasswordInputState>(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<BackupPasswordFailure | null>(null);
  // 重新输入即撤掉上一次的失败提示；提交时原生清空输入框发的空状态不算（免得盖掉刚回来的失败）
  const onInput = (set: (next: PasswordInputState) => void, next: PasswordInputState) => {
    set(next);
    if (!next.empty) setFailure(null);
  };
  const [changed, setChanged] = useState(false);
  const ready = current.valid && next.valid;

  const submit = async () => {
    const currentField = currentInput.current;
    const nextField = nextInput.current;
    if (currentField === null || nextField === null) return;
    const [currentHandle, nextHandle] = await Promise.all([
      currentField.stage(),
      nextField.stage(),
    ]);
    const result = await localWalletCommands.changeBackupPassword(currentHandle, nextHandle);
    if (result.ok) setChanged(true);
    else setFailure(backupPasswordFailureOf(result));
  };

  const change = () => {
    if (submitting || !ready) return;
    setSubmitting(true);
    setFailure(null);
    submit()
      .catch((error: unknown) => {
        if (classifyWalletError(error) !== "userRejected") setFailure({ kind: "failed" });
      })
      .finally(() => setSubmitting(false));
  };

  return (
    <Screen surface="plain" underHeader>
      <Header title={t`Change backup password`} />
      {changed ? (
        <BackupPasswordDone
          testID="change-backup-password-done"
          title={t`Password changed`}
          body={t`Use the new password to restore your backup from now on. The old one no longer works.`}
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
              {t`Your backup will be locked with the new password. Nothing is re-uploaded.`}
            </Text>
            <PasswordInputView
              testID="change-backup-password-current"
              ref={currentInput}
              mode="enter"
              placeholder={t`Current password`}
              textColor={colors.foreground}
              placeholderColor={colors.text3}
              surfaceColor={colors.fill2}
              onPasswordState={(event) => onInput(setCurrent, event.nativeEvent)}
              style={{ height: passwordInputHeight("enter") }}
            />
            <ForgotPasswordLink />
            <PasswordInputView
              testID="change-backup-password-new"
              ref={nextInput}
              mode="create"
              placeholder={t`New password`}
              confirmPlaceholder={t`Confirm password`}
              textColor={colors.foreground}
              placeholderColor={colors.text3}
              surfaceColor={colors.fill2}
              onPasswordState={(event) => onInput(setNext, event.nativeEvent)}
              style={{ height: passwordInputHeight("create") }}
            />
            <PasswordStrength state={next} />
            {failure !== null && <BackupPasswordError failure={failure} />}
          </FormScrollView>
          <BottomActionBar variant="stack">
            <Button
              loading={submitting}
              testID="change-backup-password-submit"
              variant="primary"
              size="large"
              full
              disabled={!ready}
              onPress={change}
            >
              {t`Change password`}
            </Button>
          </BottomActionBar>
        </>
      )}
    </Screen>
  );
}
