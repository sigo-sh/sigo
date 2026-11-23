import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";

import type { AuthenticationAvailability } from "../../../modules/sigla-app-lock/src";
import {
  appLockAvailabilityQuery,
  disableAppLock,
  enableAppLock,
  useAppLockEnabled,
} from "../../platform/app-lock/appLockRuntime";
import { SettingsRow, Toggle } from "../../ui";

/**
 * Security 页的「App lock」开关（SIGLA-1494）：默认关；打开前先过一次设备认证（取消 / 失败保持关），
 * 设备既无生物识别也无锁屏密码时置灰并说明。偏好跟随设备，不跟随账户。
 */
export function AppLockPreferenceRow() {
  const { t } = useLingui();
  const enabled = useAppLockEnabled();
  const availability = useQuery(appLockAvailabilityQuery).data;
  const label = t`App lock`;
  const available = availability === "available";

  const unavailableReason: Partial<Record<AuthenticationAvailability, string>> = {
    notEnrolled: t`Set a device passcode to use App lock`,
    unsupported: t`Not available on this device`,
  };
  const sub =
    (availability === undefined ? undefined : unavailableReason[availability]) ??
    t`Ask for biometrics or device passcode after 1 minute away`;

  return (
    <SettingsRow
      label={label}
      sub={sub}
      testID="app-lock-row"
      control={
        <Toggle
          on={enabled}
          // 已开着的锁总能关掉（设备后来撤了密码也不该卡住）；打开要求设备认证可用。
          disabled={!enabled && !available}
          onChange={(next) => {
            if (next) void enableAppLock();
            else disableAppLock();
          }}
          accessibilityLabel={label}
          testID="app-lock-toggle"
        />
      }
    />
  );
}
