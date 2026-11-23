/** 已读回执开关（SIGLA-2136）：设置归 SOCIAL_DB，经 `@sigla/social` 的 headless hook 读写；对等且回溯生效。 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useDmSession, useSocialSettings } from "@sigla/social";

import { ToggleControl } from "./settingsControls";

export function ReadReceiptsControl() {
  const { i18n } = useLingui();
  const session = useDmSession();
  const { settings, update } = useSocialSettings(session);
  if (settings === null) return null;
  return (
    <ToggleControl
      checked={settings.readReceipts}
      onCheckedChange={(next) => void update({ readReceipts: next }).catch(() => undefined)}
      label={i18n._(msg`Read receipts`)}
    />
  );
}
