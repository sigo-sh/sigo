// 电脑详情里的「最近活动」（规格 §10.1，SIGLA-2260 / 2264，ADR-0271 §2）：所有者级审计的 6 个 stage（接入 / 移除 / 远程关开关 /
// 信任变化 / 审批手机变化 / 安全事故），新的在前。只显示这台电脑上的动作，不含路径、网址与命令内容。
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle, Laptop, Power, ShieldCheck, Smartphone, Unplug } from "lucide-react";

import type { DesktopNodeActivityView } from "@sigla/execution-target";
import { formatDateTime } from "@sigla/shared-kernel";
import { cn, SettingsRow } from "@sigla/uikit";

const ICONS = {
  desktop_node_enrolled: Laptop,
  desktop_node_removed: Unplug,
  desktop_node_disabled: Power,
  desktop_trust_changed: ShieldCheck,
  desktop_approver_changed: Smartphone,
  desktop_security_incident: AlertTriangle,
} as const;

/** 一条活动的人话：按 stage 取该 stage 用到的字段（其余留空）。 */
export function activityLabel(event: DesktopNodeActivityView): MessageDescriptor {
  const name = event.deviceName ?? "";
  switch (event.stage) {
    case "desktop_node_enrolled":
      return msg`Added as a computer`;
    case "desktop_node_removed":
      return event.reason === "session_ended"
        ? msg`Removed because the session ended`
        : msg`Removed`;
    case "desktop_node_disabled":
      return msg`Turned off from another device`;
    case "desktop_trust_changed":
      return event.on === true
        ? msg`Trust turned on`
        : event.by === "remote"
          ? msg`Trust turned off from another device`
          : msg`Trust turned off on this computer`;
    case "desktop_approver_changed":
      return event.action === "removed"
        ? msg({ message: `Approval phone removed: ${ph({ name })}` })
        : msg({ message: `Approval phone added: ${ph({ name })}` });
    case "desktop_security_incident":
      return msg({ message: `Security incident reported: ${ph({ code: event.code ?? "" })}` });
  }
}

/** 详情里的一行活动：图标 + 人话 + 时刻（稿 `web-bot-execution` 的 Recent activity）。 */
export function ActivityRow({ event }: { readonly event: DesktopNodeActivityView }) {
  const { i18n } = useLingui();
  const Icon = ICONS[event.stage];
  const warn = event.stage === "desktop_security_incident";
  return (
    <div
      className="flex items-center gap-2.5 px-3 py-2"
      data-testid={`bot-settings-node-activity-${event.stage}`}
    >
      <span
        aria-hidden="true"
        className={cn(
          "rounded-control flex size-6 shrink-0 items-center justify-center",
          warn ? "bg-warning/12 text-warning" : "bg-fill-2 text-muted-foreground",
        )}
      >
        <Icon className="size-3.5" strokeWidth={2} />
      </span>
      <span className="text-label text-foreground min-w-0 flex-1 truncate">
        {i18n._(activityLabel(event))}
      </span>
      <span className="text-label text-muted-foreground shrink-0 tabular-nums">
        {formatDateTime(Date.parse(event.at), i18n.locale)}
      </span>
    </div>
  );
}

/** 设置页里的旧版整块（保留给设置区的直接引用；详情改用 `ActivityRow`）。 */
export function DesktopNodeActivity({
  activity,
}: {
  readonly activity: readonly DesktopNodeActivityView[];
}) {
  const { t } = useLingui();
  if (activity.length === 0) return null;
  return (
    <SettingsRow
      label={t`Recent activity`}
      description={t`Who connected, turned things off or changed trust on this computer.`}
      data-testid="bot-settings-node-activity"
    >
      <div className="flex flex-col items-end gap-2">
        {activity.map((event) => (
          <ActivityRow key={`${event.stage}:${event.at}`} event={event} />
        ))}
      </div>
    </SettingsRow>
  );
}
