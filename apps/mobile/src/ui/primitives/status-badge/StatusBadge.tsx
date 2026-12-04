// 四状态徽标：状态点 + 状态名。取值与 web 相同（等你处理 / 进行中 / 已完成 / 空闲），
// 色值来自 design-tokens 的 status-* 专用槽，平台差异只在 token mode 里，本件不判断平台。
import { Text, View } from "react-native";

import type { ThemeColorKey } from "../../../platform/theme/palette.ts";

/** Inbox 四个分组的状态；与 `@sigo/terminals` 的 `InboxGroup` 同值，组件库不依赖领域包。 */
export type Status = "attention" | "active" | "done" | "idle";

const STATUS_TOKEN = {
  attention: { color: "statusAttention", bg: "bg-status-attention", text: "text-status-attention" },
  active: { color: "statusActive", bg: "bg-status-active", text: "text-status-active" },
  done: { color: "statusDone", bg: "bg-status-done", text: "text-status-done" },
  idle: { color: "statusIdle", bg: "bg-status-idle", text: "text-status-idle" },
} as const satisfies Record<
  Status,
  { readonly color: ThemeColorKey; readonly bg: string; readonly text: string }
>;

/** Canonical agent status labels (shared by group headers and screen readers). */
export const STATUS_LABEL: Record<Status, string> = {
  attention: "Needs you",
  active: "In progress",
  done: "Done",
  idle: "Idle",
};

/** 状态对应的调色板键：需要 imperative 取色（SVG、原生控件）时用 `colors[statusColor(s)]`。 */
export function statusColor(status: Status): ThemeColorKey {
  return STATUS_TOKEN[status].color;
}

const DOT_SIZE = { sm: "h-[6px] w-[6px]", md: "h-[8px] w-[8px]" } as const;

/** 状态点：纯装饰，读屏文案由所在行自己拼。 */
export function StatusDot({
  status,
  size = "md",
}: {
  status: Status;
  size?: keyof typeof DOT_SIZE;
}) {
  return (
    <View
      accessible={false}
      testID={`status-dot-${status}`}
      className={`rounded-full ${DOT_SIZE[size]} ${STATUS_TOKEN[status].bg}`}
    />
  );
}

/** 状态名文字，用状态色。 */
export function StatusLabel({ status, className }: { status: Status; className?: string }) {
  return (
    <Text className={`text-label font-medium ${STATUS_TOKEN[status].text} ${className ?? ""}`}>
      {STATUS_LABEL[status]}
    </Text>
  );
}
