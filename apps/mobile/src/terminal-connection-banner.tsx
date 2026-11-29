import { Text, View } from "react-native";

import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { Button } from "./ui/primitives/button/Button.tsx";
import { Icon } from "./ui/primitives/icon/Icon.tsx";

/** 终端连接失败的三种来源：断流、打不开、终端本身已不在了。文案不能混用。 */
export type TerminalConnectionKind = "disconnected" | "failed" | "unavailable";

/** 把最后一帧的到达时间写成 24 小时制 HH:MM；画板里的 10:42 只是示例，界面必须用真实时间。 */
export function lastFrameClock(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

const COPY: Record<
  TerminalConnectionKind,
  {
    title: string;
    retry: string;
    icon: "cloud-offline-outline" | "alert-circle-outline" | "warning-outline";
    detail: (lastFrameAt: number | undefined) => string;
  }
> = {
  disconnected: {
    title: "连接中断，正在重连",
    retry: "重连",
    icon: "cloud-offline-outline",
    detail: (lastFrameAt) =>
      lastFrameAt === undefined
        ? "还没有收到可保留的终端画面。"
        : `显示的是 ${lastFrameClock(lastFrameAt)} 的最后画面`,
  },
  failed: {
    title: "无法打开终端",
    retry: "重新连接",
    icon: "alert-circle-outline",
    detail: (lastFrameAt) =>
      lastFrameAt === undefined
        ? "首次连接没有成功，没有旧画面可保留。"
        : `显示的是 ${lastFrameClock(lastFrameAt)} 的最后画面`,
  },
  unavailable: {
    title: "终端链接已失效",
    retry: "重新检查",
    icon: "warning-outline",
    detail: (lastFrameAt) =>
      lastFrameAt === undefined
        ? "这个终端可能已经关闭，或在电脑上被移除。"
        : `这个终端已失效；显示的是 ${lastFrameClock(lastFrameAt)} 的最后画面`,
  },
};

/**
 * 连接中断横幅（IOSStateReconnect）：断流时保留最后画面并标出真实更新时间；终端失效用单独文案，
 * 不冒充普通断线重连。重连由用户点按触发，恢复后先核对最新画面再发送。
 */
export function TerminalConnectionBanner({
  kind,
  lastFrameAt,
  reconnecting = false,
  retryExhausted = false,
  onRetry,
  onSpaces,
}: {
  kind: TerminalConnectionKind;
  lastFrameAt?: number | undefined;
  /** 已点按重连、正在重新建立连接。按钮转圈，旧画面仍按最后更新时间展示。 */
  reconnecting?: boolean | undefined;
  /** 终端失效已经重查过一次：不再重复提供重试，避免无效动作。 */
  retryExhausted?: boolean | undefined;
  onRetry: () => void;
  /** 终端失效时优先回 Spaces 重新打开；iPad 侧栏常驻，不传。 */
  onSpaces?: (() => void) | undefined;
}) {
  const colors = useThemeColors();
  const copy = COPY[kind];
  const returnToSpaces = kind === "unavailable" && onSpaces !== undefined;
  const action = returnToSpaces
    ? { label: "回到 Spaces", onPress: onSpaces }
    : kind === "unavailable" && retryExhausted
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
          {reconnecting ? "正在重新连接…" : copy.title}
        </Text>
        <Text testID="terminal-connection-detail" className="text-label text-fg-muted">
          {copy.detail(lastFrameAt)}
        </Text>
      </View>
      {reconnecting ? (
        <Button
          testID="terminal-connection-banner-button"
          size="small"
          variant="secondary"
          loading
          disabled
          accessibilityLabel="正在重新连接"
        >
          正在重连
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
