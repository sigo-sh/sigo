import { useLingui } from "@lingui/react/macro";

import { setHapticsEnabled, useHapticsEnabled } from "../../platform/haptics/hapticsPreference";
import { SettingsRow, Toggle } from "../../ui";

/**
 * Appearance 页 Feel 组的 Haptics 开关（SIGLA-641 / SIGLA-618 裁决②前置条件 2）**默认开**。关掉即全仓零触觉——
 * 闸门在门面 `platform/haptics/haptics.ts` 的唯一执行口上，不在各触点，不存在「某个触点忘了看开关」的漏网。
 */
export function HapticsPreferenceRow() {
  const { t } = useLingui();
  const enabled = useHapticsEnabled();
  const label = t`Haptics`;

  return (
    <SettingsRow
      label={label}
      sub={t`On fills and slider steps`}
      testID="haptics-preference-row"
      control={
        <Toggle
          on={enabled}
          onChange={setHapticsEnabled}
          accessibilityLabel={label}
          testID="haptics-toggle"
        />
      }
    />
  );
}
