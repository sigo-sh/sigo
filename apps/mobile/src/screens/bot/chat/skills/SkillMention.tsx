// 线程回放里的点名 chip（SIGLA-2496 / SIGLA-2494；输入框本身已迁统一 Composer，SIG-249）。
// `SkillRefChips`：用户消息上的 chip，点开看**钉住版本**的只读视图（skill 已删 / 版本被裁剪显示 `[skill removed]`）。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { SkillRef } from "@sigla/agent-tooling";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useBotSkillVersion } from "@sigla/skills";
import { SKILL_MENTION_REMOVED } from "@sigla/skills/shell";

import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import { SkillVersionChip } from "../SkillVersionChip";

/** 线程回放里用户消息上的点名 chip：点开看钉住版本的只读视图。 */
export function SkillRefChips({
  session,
  demand,
  refs,
}: {
  readonly session: UserSessionMetadata;
  readonly demand: MarketDataDemand;
  readonly refs: readonly SkillRef[];
}) {
  if (refs.length === 0) return null;
  return (
    <View testID="bot-chat-skill-chips" className="flex-row flex-wrap justify-end gap-[6px]">
      {refs.map((ref) => (
        <SkillRefChip key={ref.skillId} session={session} demand={demand} skillRef={ref} />
      ))}
    </View>
  );
}

function SkillRefChip({
  session,
  demand,
  skillRef,
}: {
  readonly session: UserSessionMetadata;
  readonly demand: MarketDataDemand;
  readonly skillRef: SkillRef;
}) {
  const { t } = useLingui();
  const pinned = useBotSkillVersion(session, skillRef.skillId, skillRef.version, demand);
  const lookup = pinned.isError ? ("removed" as const) : pinned.data;
  return (
    <SkillVersionChip
      testID="bot-chat-skill-chip"
      lookup={lookup}
      fallbackLabel={pinned.isError ? SKILL_MENTION_REMOVED : t`Skill`}
      version={skillRef.version}
    />
  );
}
