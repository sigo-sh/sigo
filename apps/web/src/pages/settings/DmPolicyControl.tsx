/**
 * 私信策略三档（ADR-0252 §2，SIGLA-2137）：谁能给我发私信——Everyone（陌生人进请求箱）/ Following（只我关注的人）/
 * Nobody。只挡新会话，已接受的会话不受影响。设置归 SOCIAL_DB，经 `@sigla/social` 的 headless hook 读写。
 */
import { Trans } from "@lingui/react/macro";

import { useDmSession, useSocialSettings } from "@sigla/social";
import { isDmPolicy } from "@sigla/social/shell";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

export function DmPolicyControl() {
  const session = useDmSession();
  const { settings, saving, update } = useSocialSettings(session);
  if (settings === null) return null;
  return (
    <SegmentedToggleGroup
      type="single"
      value={settings.dmPolicy}
      disabled={saving}
      onValueChange={(value) => {
        // single 模式再点已选项会回 ""，忽略以免清空选择。
        if (isDmPolicy(value)) void update({ dmPolicy: value }).catch(() => undefined);
      }}
      data-testid="dm-policy"
    >
      <SegmentedToggleGroupItem value="everyone" data-testid="dm-policy-everyone">
        <Trans>Everyone</Trans>
      </SegmentedToggleGroupItem>
      <SegmentedToggleGroupItem value="following" data-testid="dm-policy-following">
        <Trans>Following</Trans>
      </SegmentedToggleGroupItem>
      <SegmentedToggleGroupItem value="nobody" data-testid="dm-policy-nobody">
        <Trans>Nobody</Trans>
      </SegmentedToggleGroupItem>
    </SegmentedToggleGroup>
  );
}
