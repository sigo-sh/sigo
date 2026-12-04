import { useState } from "react";
import { ActivityIndicator, Alert } from "react-native";

import { Callout, SettingsGroup, SettingsRow } from "../ui/index.ts";
import { AppleRevokeError, StaleSessionError } from "./account-client.ts";

// App 内删除账号（App Store 审核指南 5.1.1(v)）。没有对应画板：按 IOSSettings 的 inset grouped 风格放在
// 「我的电脑」底部，确认用系统 Alert 的 destructive 按钮；文案与 Web 的删除账号一致。

type Failure = "stale" | "apple" | "failed";

const FAILURE_TEXT: Record<Failure, string> = {
  stale: "To confirm it's you, sign out and sign in again before deleting your account.",
  apple:
    "Could not revoke Sign in with Apple right now. Your account was not deleted. Please try again later.",
  failed: "Could not delete your account. Please try again.",
};

function failureOf(error: unknown): Failure {
  if (error instanceof StaleSessionError) return "stale";
  if (error instanceof AppleRevokeError) return "apple";
  return "failed";
}

function consequence(computers: number | undefined) {
  if (computers === undefined) return "All computers on this account will be unlinked";
  if (computers === 0) return "There are no computers on this account";
  if (computers === 1) return "1 computer will be unlinked";
  return `${computers} computers will be unlinked`;
}

export function DeleteAccountGroup({
  name,
  computers,
  onDelete,
}: {
  name: string;
  /** 账号里的电脑数；还没读到时为 undefined。 */
  computers: number | undefined;
  onDelete: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure>();

  function remove() {
    setPending(true);
    setFailure(undefined);
    // 成功后账号页整体换成欢迎页，这里不再更新状态。
    onDelete().catch((error: unknown) => {
      setFailure(failureOf(error));
      setPending(false);
    });
  }

  function confirm() {
    if (pending) return;
    Alert.alert(
      `Delete account ${name}?`,
      `${consequence(computers)}. No device will be able to open them through this account afterward. Trusted devices on each computer can still connect, and each computer will show "Account unlinked". This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete account", style: "destructive", onPress: remove },
      ],
    );
  }

  return (
    <>
      {failure && (
        <Callout tone="destructive" alert testID="delete-account-failed">
          {FAILURE_TEXT[failure]}
        </Callout>
      )}
      <SettingsGroup footer="All computers on this account will be unlinked and sign-in records will be permanently removed. Trusted devices on each computer are unaffected.">
        <SettingsRow
          label="Delete account"
          destructive
          onPress={confirm}
          accessibilityRole="button"
          accessibilityState={{ busy: pending, disabled: pending }}
          {...(pending && { control: <ActivityIndicator /> })}
        />
      </SettingsGroup>
    </>
  );
}
