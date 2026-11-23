import { useLingui } from "@lingui/react/macro";

import { useDmSession, useSocialSettings, type DmPolicy } from "@sigla/social";

import { SettingsRow } from "../../ui";

/**
 * Security 页 Privacy 组的「Who can message you」（SIGLA-2137，ADR-0252 §2）：Everyone（陌生人进请求箱）/
 * Following（只我关注的人）/ Nobody。只挡新会话，已接受的会话不受影响。设置归 SOCIAL_DB；未登录 / 未加载时不渲染。
 */
export function DmPolicyRow() {
  const { t } = useLingui();
  const session = useDmSession();
  const { settings, update } = useSocialSettings(session);
  if (settings === null) return null;
  const label = t`Who can message you`;
  return (
    <SettingsRow<DmPolicy>
      label={label}
      testID="dm-policy-row"
      menu={{
        title: label,
        testID: "dm-policy",
        value: settings.dmPolicy,
        options: [
          { value: "everyone", label: t`Everyone`, testID: "dm-policy-everyone" },
          { value: "following", label: t`People you follow`, testID: "dm-policy-following" },
          { value: "nobody", label: t`Nobody`, testID: "dm-policy-nobody" },
        ],
        onSelect: (dmPolicy) => void update({ dmPolicy }).catch(() => undefined),
      }}
    />
  );
}
