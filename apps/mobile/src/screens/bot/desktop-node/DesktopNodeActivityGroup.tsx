// 电脑详情里的「最近活动」（SIGLA-2261，对齐 web `DesktopNodeActivity`；规格 §10.1，SIGLA-2260，ADR-0271 §2）：所有者级审计的
// 6 个 stage（接入 / 移除 / 远程关开关 / 信任变化 / 审批手机变化 / 安全事故），新的在前。只显示这台电脑上的动作，不含路径、
// 网址与命令内容。没有活动整组不出。msgid 与 web 一致。
import { Text, View } from "react-native";
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { DesktopNodeActivityView } from "@sigla/execution-target";
import { formatDateTime } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, SettingsGroup, SettingsRow, type IconName } from "../../../ui";

const ICONS: Record<DesktopNodeActivityView["stage"], IconName> = {
  desktop_node_enrolled: "laptop-outline",
  desktop_node_removed: "remove-circle-outline",
  desktop_node_disabled: "close-circle-outline",
  desktop_trust_changed: "shield-checkmark-outline",
  desktop_approver_changed: "phone-portrait-outline",
  desktop_security_incident: "warning-outline",
};

/** 一条活动的人话：按 stage 取该 stage 用到的字段（其余留空）。 */
function activityLabel(event: DesktopNodeActivityView): MessageDescriptor {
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

export function DesktopNodeActivityGroup({
  activity,
}: {
  activity: readonly DesktopNodeActivityView[];
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  if (activity.length === 0) return null;
  return (
    <SettingsGroup
      caption={t`Recent activity`}
      footer={t`Who connected, turned things off or changed trust on this computer.`}
    >
      {activity.map((event, index) => (
        <SettingsRow
          key={`${event.stage}:${event.at}`}
          testID={`bot-computer-activity-${event.stage}`}
          label={
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Icon
                name={ICONS[event.stage]}
                size={14}
                color={event.stage === "desktop_security_incident" ? colors.warning : colors.text3}
              />
              <Text className="min-w-0 flex-1 text-body text-foreground" numberOfLines={2}>
                {i18n._(activityLabel(event))}
              </Text>
            </View>
          }
          value={formatDateTime(Date.parse(event.at), i18n.locale)}
          last={index === activity.length - 1}
        />
      ))}
    </SettingsGroup>
  );
}
