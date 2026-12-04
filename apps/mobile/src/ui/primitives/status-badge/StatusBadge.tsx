// Four-state status badge: status dot + status label. Values match web (Needs you / In progress / Done / Idle);
// colors come from dedicated design-tokens status-* slots, with platform differences handled in token mode rather than here.
import { Text, View } from "react-native";

import type { ThemeColorKey } from "../../../platform/theme/palette.ts";

/** Status for the four Inbox groups; matches `@sigo/terminals` `InboxGroup`, kept decoupled from domain packages. */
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

/** Palette key for the status color: use `colors[statusColor(s)]` when imperative color access (SVG, native controls) is needed. */
export function statusColor(status: Status): ThemeColorKey {
  return STATUS_TOKEN[status].color;
}

const DOT_SIZE = { sm: "h-[6px] w-[6px]", md: "h-[8px] w-[8px]" } as const;

/** Decorative status dot; screen-reader text is composed by the containing row. */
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

/** Status label text using the status color. */
export function StatusLabel({ status, className }: { status: Status; className?: string }) {
  return (
    <Text className={`text-label font-medium ${STATUS_TOKEN[status].text} ${className ?? ""}`}>
      {STATUS_LABEL[status]}
    </Text>
  );
}
