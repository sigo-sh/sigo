import { Trans } from "@lingui/react/macro";

import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

import { useThemeStore, type ThemePreference } from "./theme";

/** 主题三档：Dark / Light / System，选择持久化（theme store）。 */
export function ThemePreferenceToggle() {
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);
  return (
    <SegmentedToggleGroup
      type="single"
      value={preference}
      onValueChange={(value) => {
        // single 模式再点已选项会回 ""，忽略以免清空选择。
        if (value) setPreference(value as ThemePreference);
      }}
      data-testid="theme-preference"
    >
      <SegmentedToggleGroupItem value="dark" data-testid="theme-dark">
        <Trans>Dark</Trans>
      </SegmentedToggleGroupItem>
      <SegmentedToggleGroupItem value="light" data-testid="theme-light">
        <Trans>Light</Trans>
      </SegmentedToggleGroupItem>
      <SegmentedToggleGroupItem value="system" data-testid="theme-system">
        <Trans>System</Trans>
      </SegmentedToggleGroupItem>
    </SegmentedToggleGroup>
  );
}
