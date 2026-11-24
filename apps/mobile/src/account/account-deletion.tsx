import { useState } from "react";
import { ActivityIndicator, Alert } from "react-native";

import { Callout, SettingsGroup, SettingsRow } from "../ui/index.ts";
import { AppleRevokeError, StaleSessionError } from "./account-client.ts";

// App 内删除账号（App Store 审核指南 5.1.1(v)）。没有对应画板：按 IOSSettings 的 inset grouped 风格放在
// 「我的电脑」底部，确认用系统 Alert 的 destructive 按钮；文案与 Web 的删除账号一致。

type Failure = "stale" | "apple" | "failed";

const FAILURE_TEXT: Record<Failure, string> = {
  stale: "为确认是你本人，请退出后重新登录，再删除账号。",
  apple: "暂时无法撤销 Apple 登录授权，账号没有删除，请稍后重试。",
  failed: "删除没有成功，请重试。",
};

function failureOf(error: unknown): Failure {
  if (error instanceof StaleSessionError) return "stale";
  if (error instanceof AppleRevokeError) return "apple";
  return "failed";
}

function consequence(computers: number | undefined) {
  if (computers === undefined) return "账号里的电脑会全部解除链接";
  if (computers === 0) return "账号里还没有电脑";
  return `${computers} 台电脑会解除链接`;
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
      `删除账号 ${name}？`,
      `${consequence(computers)}，之后任何设备都不能再通过这个账号打开它们。电脑上已信任的设备仍能访问，电脑会提示「账号已解除」。删除后无法恢复。`,
      [
        { text: "取消", style: "cancel" },
        { text: "删除账号", style: "destructive", onPress: remove },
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
      <SettingsGroup footer="账号里的电脑全部解除链接，登录记录一并删除，无法恢复。电脑上已信任的设备不受影响。">
        <SettingsRow
          label="删除账号"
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
