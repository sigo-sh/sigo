/**
 * 私信通知预览开关（SIGLA-2143）：关掉后手机推送与桌面系统通知都只显示发送者名字 +「New message」。
 * 设置归 SOCIAL_DB，经 `@sigla/social` 的 headless hook 读写，与 mobile 同一条设置。
 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useDmSession, useSocialSettings } from "@sigla/social";

import { ToggleControl } from "./settingsControls";

export function DmPushPreviewControl() {
  const { i18n } = useLingui();
  const session = useDmSession();
  const { settings, update } = useSocialSettings(session);
  if (settings === null) return null;
  return (
    <ToggleControl
      checked={settings.dmPushPreview}
      onCheckedChange={(next) => void update({ dmPushPreview: next }).catch(() => undefined)}
      label={i18n._(msg`Show message preview`)}
    />
  );
}
