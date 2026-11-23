/**
 * 消息通知设置——后台成交通知与成交提示音开关（「设置」tab）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import {
  setBackgroundFillNotificationsEnabled,
  setSoundEnabled,
  useBackgroundFillNotificationsEnabled,
  useSoundEnabled,
} from "../store/tradeSettingsStore";
import { SettingsList, SettingsSection } from "./SettingsSection";
import { SettingToggleRow } from "./SettingToggleRow";

export function NotificationSettingsField(): JSX.Element {
  const soundEnabled = useSoundEnabled();
  const backgroundFillNotificationsEnabled = useBackgroundFillNotificationsEnabled();

  return (
    <SettingsSection title={<Trans>Notifications</Trans>}>
      <SettingsList>
        <SettingToggleRow
          label={<Trans>Show Background Fill Notifications</Trans>}
          checked={backgroundFillNotificationsEnabled}
          testId="background-fill-notifications-toggle"
          onCheckedChange={setBackgroundFillNotificationsEnabled}
        />
        <SettingToggleRow
          label={<Trans>Fill sound</Trans>}
          checked={soundEnabled}
          onCheckedChange={setSoundEnabled}
        />
      </SettingsList>
    </SettingsSection>
  );
}
