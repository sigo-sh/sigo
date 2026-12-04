import { Text, View } from "react-native";

import type {
  TerminalConnectionIssue,
  TerminalFailureScope,
} from "./environment/connection-scope.ts";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { Button } from "./ui/primitives/button/Button.tsx";
import { Icon } from "./ui/primitives/icon/Icon.tsx";

/** 终端连接失败的三种来源：断流、打不开、终端本身已不在了。文案不能混用。 */
export type TerminalConnectionKind = "disconnected" | "failed" | "unavailable";

/** 横幅所需的故障分类描述（对齐 `TerminalConnectionIssue`，`scope` 缺省按单窗格处理）。 */
export type TerminalBannerIssue = Pick<
  TerminalConnectionIssue,
  "kind" | "targetName" | "identityMismatch" | "coreUnreachable"
> & {
  readonly scope?: TerminalFailureScope | undefined;
};

/** 把最后一帧的到达时间写成 24 小时制 HH:MM；画板里的 10:42 只是示例，界面必须用真实时间。 */
export function lastFrameClock(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

interface BannerCopy {
  title: string;
  retry: string;
  icon: "cloud-offline-outline" | "alert-circle-outline" | "warning-outline";
  detail: (lastFrameAt: number | undefined) => string;
}

const COPY: Record<TerminalConnectionKind, BannerCopy> = {
  disconnected: {
    title: "Connection lost, reconnecting",
    retry: "Reconnect",
    icon: "cloud-offline-outline",
    detail: (lastFrameAt) =>
      lastFrameAt === undefined
        ? "No terminal frame received yet."
        : `Showing the last frame from ${lastFrameClock(lastFrameAt)}`,
  },
  failed: {
    title: "Could not open terminal",
    retry: "Reconnect",
    icon: "alert-circle-outline",
    detail: (lastFrameAt) =>
      lastFrameAt === undefined
        ? "Initial connection failed; no previous frame to show."
        : `Showing the last frame from ${lastFrameClock(lastFrameAt)}`,
  },
  unavailable: {
    title: "Terminal link unavailable",
    retry: "Check again",
    icon: "warning-outline",
    detail: (lastFrameAt) =>
      lastFrameAt === undefined
        ? "This terminal may have closed or been removed on the computer."
        : `This terminal is no longer available; showing the last frame from ${lastFrameClock(lastFrameAt)}`,
  },
};

function resolveScopedCopy(issue: TerminalBannerIssue): BannerCopy {
  const { kind, scope, targetName, identityMismatch, coreUnreachable } = issue;
  if (kind === "unavailable" || !scope || scope === "pane") {
    return COPY[kind];
  }
  if (scope === "transport") {
    return {
      title: "Connection lost, reconnecting",
      retry: "Reconnect",
      icon: "cloud-offline-outline",
      detail: (lastFrameAt) =>
        lastFrameAt === undefined
          ? "Connection to the relay or computer was lost; no terminal frame received yet."
          : `Connection to the relay or computer was lost; showing the last frame from ${lastFrameClock(lastFrameAt)}`,
    };
  }
  if (scope === "local_core") {
    return {
      title: coreUnreachable ? "Local core unreachable" : "Local core lost, reconnecting",
      retry: "Reconnect",
      icon: "warning-outline",
      detail: (lastFrameAt) =>
        lastFrameAt === undefined
          ? "Companion is reconnecting to the local core; no terminal frame received yet."
          : `Companion is reconnecting to the local core; showing the last frame from ${lastFrameClock(lastFrameAt)}`,
    };
  }
  const name = targetName ?? "This remote machine";
  if (identityMismatch) {
    return {
      title: "Remote machine identity changed",
      retry: "Reconnect",
      icon: "alert-circle-outline",
      detail: (lastFrameAt) =>
        lastFrameAt === undefined
          ? `${name}'s remote core identity changed from before. This computer and other remote machines are unaffected.`
          : `${name}'s remote core identity changed from before. This computer and other remote machines are unaffected; showing the last frame from ${lastFrameClock(lastFrameAt)}`,
    };
  }
  return {
    title: "Remote machine disconnected, reconnecting",
    retry: "Reconnect",
    icon: "cloud-offline-outline",
    detail: (lastFrameAt) =>
      lastFrameAt === undefined
        ? `${name} is temporarily unreachable. This computer and other remote machines are unaffected.`
        : `${name} is temporarily unreachable. This computer and other remote machines are unaffected; showing the last frame from ${lastFrameClock(lastFrameAt)}`,
  };
}

/**
 * 连接中断横幅（IOSStateReconnect / SIGO-263）：
 * - 按四范围区分环境传输中断、本机 core 失联、机器目标掉线/身份失配与单窗格终端流中断；
 * - 断流时保留最后画面并标出真实更新时间；终端失效用单独文案，不冒充普通断线重连；
 * - 恢复后等待新首帧就绪，由用户核对最新画面后再按隐式接管规则发送。
 */
export function TerminalConnectionBanner({
  issue,
  lastFrameAt,
  reconnecting = false,
  retryExhausted = false,
  onRetry,
  onSpaces,
}: {
  /** 四范围故障分类、目标名、身份失配与 core 不可达信息。 */
  issue: TerminalBannerIssue;
  lastFrameAt?: number | undefined;
  /** 已点按重连、正在重新建立连接。按钮转圈，旧画面仍按最后更新时间展示。 */
  reconnecting?: boolean | undefined;
  /** 终端失效已经重查过一次：不再重复提供重试，避免无效动作。 */
  retryExhausted?: boolean | undefined;
  onRetry: () => void;
  /** 终端失效或机器身份失配时优先回 Spaces；iPad 侧栏常驻，不传。 */
  onSpaces?: (() => void) | undefined;
}) {
  const colors = useThemeColors();
  const { kind, identityMismatch = false } = issue;
  const copy = resolveScopedCopy(issue);
  const returnToSpaces = (kind === "unavailable" || identityMismatch) && onSpaces !== undefined;
  const action = returnToSpaces
    ? { label: "Back to Spaces", onPress: onSpaces }
    : identityMismatch || (kind === "unavailable" && retryExhausted)
      ? undefined
      : { label: copy.retry, onPress: onRetry };
  return (
    <View
      accessibilityRole="alert"
      testID="terminal-connection-banner"
      className="mx-4 my-1 flex-row items-center gap-3 rounded-banner bg-status-attention-dim px-banner-pad py-3"
    >
      <Icon name={copy.icon} size={20} color={colors.statusAttention} />
      <View className="flex-1">
        <Text className="text-body font-semibold text-fg">
          {reconnecting && !identityMismatch ? "Reconnecting…" : copy.title}
        </Text>
        <Text testID="terminal-connection-detail" className="text-label text-fg-muted">
          {copy.detail(lastFrameAt)}
        </Text>
      </View>
      {reconnecting && !identityMismatch ? (
        <Button
          testID="terminal-connection-banner-button"
          size="small"
          variant="secondary"
          loading
          disabled
          accessibilityLabel="Reconnecting"
        >
          Reconnecting
        </Button>
      ) : action === undefined ? null : (
        <Button
          testID="terminal-connection-banner-button"
          size="small"
          variant="secondary"
          accessibilityLabel={action.label}
          onPress={action.onPress}
        >
          {action.label}
        </Button>
      )}
    </View>
  );
}
