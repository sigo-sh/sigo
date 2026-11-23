import { useLingui } from "@lingui/react/macro";

import { useDmSession, useSocialSettings } from "@sigla/social";

import { SettingsRow, Toggle } from "../../ui";

/**
 * 通知页 Messages 组的「Show message preview」开关（SIGLA-2143）：默认开；关掉后私信推送仍显示发送者名字，
 * 正文换成「New message」（更强的锁屏匿名交给系统「显示预览」设置）。设置归 SOCIAL_DB，桌面通知同口径。
 * 未登录 / 未加载时不渲染。
 */
export function DmPushPreviewRow({ last }: { readonly last?: boolean }) {
  const { t } = useLingui();
  const session = useDmSession();
  const { settings, saving, update } = useSocialSettings(session);
  const label = t`Show message preview`;
  if (settings === null) return null;
  return (
    <SettingsRow
      label={label}
      sub={t`Off: notifications show the sender’s name and “New message”.`}
      last={last}
      testID="dm-push-preview-row"
      control={
        <Toggle
          on={settings.dmPushPreview}
          disabled={saving}
          onChange={(next) => void update({ dmPushPreview: next }).catch(() => undefined)}
          accessibilityLabel={label}
          testID="dm-push-preview-toggle"
        />
      }
    />
  );
}
