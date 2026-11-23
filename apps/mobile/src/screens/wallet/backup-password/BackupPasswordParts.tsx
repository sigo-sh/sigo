// 备份密码三屏（验证 / 修改 / 重置，ADR-0183 决策 5 · 稿 `backup.jsx` `VerifyPasswordScreen` / `CloudPasswordScreen`
// mode=change / `Bv2Done`）共用的小件：完成页、「忘记密码？」入口、失败文案。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { BottomActionBar, Button, FieldError, IconHero } from "../../../ui";
import { CLOUD_UNAVAILABLE_HINTS } from "../cloudUnavailableHints";
import { RESET_BACKUP_PASSWORD_ROUTE, type BackupPasswordFailure } from "./backupPasswordFailure";

export function BackupPasswordError({ failure }: { readonly failure: BackupPasswordFailure }) {
  const { t, i18n } = useLingui();
  const message = {
    wrongPassword: t`Incorrect password. Try again.`,
    weakPassword: t`This password is too weak. Choose a longer, less common one.`,
    backupNotFound: t`Your cloud backup can’t be opened anymore. Reset the backup password to back up again.`,
    cloudBackupOff: t`Cloud backup is off on this device. Turn it on first.`,
    unreachable: t`Couldn’t reach the cloud. Check your connection and try again.`,
    failed: t`Something went wrong. Try again.`,
    unavailable:
      failure.kind === "unavailable" ? i18n._(CLOUD_UNAVAILABLE_HINTS[failure.reason]) : "",
  }[failure.kind];
  return (
    <FieldError testID="backup-password-error" size="lg">
      {message}
    </FieldError>
  );
}

/** 「忘记密码？」——换到重置页（replace：重置完回到来处，不回这一屏）。 */
export function ForgotPasswordLink() {
  const { t } = useLingui();
  const router = useRouter();
  return (
    <Pressable
      testID="backup-password-forgot"
      accessibilityRole="link"
      hitSlop={8}
      onPress={() => router.replace(RESET_BACKUP_PASSWORD_ROUTE)}
      className="self-start"
    >
      <Text className="text-body font-semibold text-primary">{t`Forgot password?`}</Text>
    </Pressable>
  );
}

export function BackupPasswordDone({
  testID,
  title,
  body,
  onDone,
}: {
  readonly testID: string;
  readonly title: string;
  readonly body: string;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <View testID={testID} className="flex-1 justify-center p-6">
        <IconHero icon="checkmark" tone="long" size="lg" title={title}>
          {body}
        </IconHero>
      </View>
      <BottomActionBar variant="stack">
        <Button testID="backup-password-done" variant="primary" size="large" full onPress={onDone}>
          {t`Done`}
        </Button>
      </BottomActionBar>
    </>
  );
}
