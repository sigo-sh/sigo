import { Text, View } from "react-native";

import type { TerminalFailureScope } from "./environment/connection-scope.ts";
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

interface BannerCopy {
  title: string;
  retry: string;
  icon: "cloud-offline-outline" | "alert-circle-outline" | "warning-outline";
  detail: (lastFrameAt: number | undefined) => string;
}

const COPY: Record<TerminalConnectionKind, BannerCopy> = {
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

function resolveScopedCopy({
  kind,
  scope,
  targetName,
  identityMismatch,
  coreUnreachable,
}: {
  kind: TerminalConnectionKind;
  scope: TerminalFailureScope | undefined;
  targetName: string | undefined;
  identityMismatch: boolean | undefined;
  coreUnreachable: boolean | undefined;
}): BannerCopy {
  if (kind === "unavailable" || !scope || scope === "pane") {
    return COPY[kind];
  }
  if (scope === "transport") {
    return {
      title: "环境连接中断，正在重连",
      retry: "重连",
      icon: "cloud-offline-outline",
      detail: (lastFrameAt) =>
        lastFrameAt === undefined
          ? "中继或电脑连接中断，还没有收到可保留的终端画面。"
          : `中继或电脑连接中断；显示的是 ${lastFrameClock(lastFrameAt)} 的最后画面`,
    };
  }
  if (scope === "local_core") {
    return {
      title: coreUnreachable ? "本机 core 不可达" : "本机 core 失联，正在重连",
      retry: "重连",
      icon: "warning-outline",
      detail: (lastFrameAt) =>
        lastFrameAt === undefined
          ? "Companion 正在重连本机 core，还没有收到可保留的终端画面。"
          : `Companion 正在重连本机 core；显示的是 ${lastFrameClock(lastFrameAt)} 的最后画面`,
    };
  }
  const name = targetName ?? "该机器目标";
  if (identityMismatch) {
    return {
      title: "机器目标身份已变化",
      retry: "重连",
      icon: "alert-circle-outline",
      detail: (lastFrameAt) =>
        lastFrameAt === undefined
          ? `${name} 的远端 core 身份与之前不一致，不影响本机与其他目标。`
          : `${name} 的远端 core 身份与之前不一致，不影响本机与其他目标；显示的是 ${lastFrameClock(lastFrameAt)} 的最后画面`,
    };
  }
  return {
    title: "机器目标已断开，正在重连",
    retry: "重连",
    icon: "cloud-offline-outline",
    detail: (lastFrameAt) =>
      lastFrameAt === undefined
        ? `${name} 暂时不可达，不影响本机与其他目标。`
        : `${name} 暂时不可达，不影响本机与其他目标；显示的是 ${lastFrameClock(lastFrameAt)} 的最后画面`,
  };
}

/**
 * 连接中断横幅（IOSStateReconnect / SIGO-263）：
 * - 按四范围区分环境传输中断、本机 core 失联、机器目标掉线/身份失配与单窗格终端流中断；
 * - 断流时保留最后画面并标出真实更新时间；终端失效用单独文案，不冒充普通断线重连；
 * - 恢复后等待新首帧就绪，由用户核对最新画面后再按隐式接管规则发送。
 */
export function TerminalConnectionBanner({
  kind,
  scope,
  targetName,
  identityMismatch = false,
  coreUnreachable = false,
  lastFrameAt,
  reconnecting = false,
  retryExhausted = false,
  onRetry,
  onSpaces,
}: {
  kind: TerminalConnectionKind;
  /** 四范围故障分类：未传或 `pane` 时为单窗格断流/失效。 */
  scope?: TerminalFailureScope | undefined;
  /** 受影响机器目标名（仅 `machine_target` 使用）。 */
  targetName?: string | undefined;
  /** 机器目标永久身份失配：禁止自动或盲目重连到同址新 core。 */
  identityMismatch?: boolean | undefined;
  /** 本机 core 处于不可达状态（区别于正在重连）。 */
  coreUnreachable?: boolean | undefined;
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
  const copy = resolveScopedCopy({ kind, scope, targetName, identityMismatch, coreUnreachable });
  const returnToSpaces = (kind === "unavailable" || identityMismatch) && onSpaces !== undefined;
  const action = returnToSpaces
    ? { label: "回到 Spaces", onPress: onSpaces }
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
          {reconnecting && !identityMismatch ? "正在重新连接…" : copy.title}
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
