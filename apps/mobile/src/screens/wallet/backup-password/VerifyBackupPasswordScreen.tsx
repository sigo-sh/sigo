// 验证备份密码（ADR-0183 决策 5 · 稿 `backup.jsx` `VerifyPasswordScreen`）：Backup & recovery 中枢的「Verify backup password」
// 进这里。原生解开云端密钥文件、核对是本机这套；成功刷新「上次验证时间」（满 90 天中枢亮提醒点）。不读秘密、不弹认证。
// 密码从不进 JS：提交时原生输入 view 交出一次性句柄，由 wallet 命令释放。错误密码与篡改同一句提示。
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
import { backupPasswordFailureOf, type BackupPasswordFailure } from "./backupPasswordFailure";
import { BackupPasswordDone, BackupPasswordError, ForgotPasswordLink } from "./BackupPasswordParts";

export function VerifyBackupPasswordScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const input = useRef<PasswordInputViewHandle | null>(null);
  const [state, setState] = useState<PasswordInputState>({ empty: true, valid: false });
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<BackupPasswordFailure | null>(null);
  // 重新输入即撤掉上一次的失败提示；提交时原生清空输入框发的空状态不算（免得盖掉刚回来的失败）
  const onInput = (set: (next: PasswordInputState) => void, next: PasswordInputState) => {
    set(next);
    if (!next.empty) setFailure(null);
  };
  const [verified, setVerified] = useState(false);

  const verify = () => {
    const field = input.current;
    if (submitting || !state.valid || field === null) return;
    setSubmitting(true);
    setFailure(null);
    field
      .stage()
      .then((handle) => localWalletCommands.verifyBackupPassword(handle))
      .then((result) => {
        if (result.ok) setVerified(true);
        else setFailure(backupPasswordFailureOf(result));
      })
      .catch((error: unknown) => {
        if (classifyWalletError(error) !== "userRejected") setFailure({ kind: "failed" });
      })
      .finally(() => setSubmitting(false));
  };

  return (
    <Screen surface="plain" underHeader>
      <Header title={t`Verify backup password`} />
      {verified ? (
        <BackupPasswordDone
          testID="verify-backup-password-done"
          title={t`Password verified`}
          body={t`You can restore your accounts on a new phone. We’ll ask you again in 3 months.`}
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
              {t`Enter your backup password to confirm you still remember it. You’ll need it to restore your accounts.`}
            </Text>
            <PasswordInputView
              testID="verify-backup-password-input"
              ref={input}
              mode="enter"
              placeholder={t`Backup password`}
              textColor={colors.foreground}
              placeholderColor={colors.text3}
              surfaceColor={colors.fill2}
              onPasswordState={(event) => onInput(setState, event.nativeEvent)}
              style={{ height: passwordInputHeight("enter") }}
            />
            {failure !== null && <BackupPasswordError failure={failure} />}
            <ForgotPasswordLink />
          </FormScrollView>
          <BottomActionBar variant="stack">
            <Button
              loading={submitting}
              testID="verify-backup-password-submit"
              variant="primary"
              size="large"
              full
              disabled={!state.valid}
              onPress={verify}
            >
              {t`Verify`}
            </Button>
          </BottomActionBar>
        </>
      )}
    </Screen>
  );
}
