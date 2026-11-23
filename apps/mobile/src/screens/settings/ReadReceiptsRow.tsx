import { useLingui } from "@lingui/react/macro";

import { useDmSession, useSocialSettings } from "@sigla/social";

import { SettingsRow, Toggle } from "../../ui";

/**
 * Security 页 Privacy 组的「Read receipts」开关（SIGLA-2136）：默认开，关掉后自己也看不到别人的已读（对等）。
 * 设置归 SOCIAL_DB；改完服务端会推给已有会话，回溯生效。未登录 / 未加载时不渲染。
 */
export function ReadReceiptsRow() {
  const { t } = useLingui();
  const session = useDmSession();
  const { settings, saving, update } = useSocialSettings(session);
  const label = t`Read receipts`;
  if (settings === null) return null;

  return (
    <SettingsRow
      label={label}
      sub={t`Turn off and you won’t see theirs either`}
      testID="read-receipts-row"
      control={
        <Toggle
          on={settings.readReceipts}
          disabled={saving}
          onChange={(next) => void update({ readReceipts: next }).catch(() => undefined)}
          accessibilityLabel={label}
          testID="read-receipts-toggle"
        />
      }
    />
  );
}
