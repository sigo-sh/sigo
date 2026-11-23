// 库页 Select 批量启停（SIGLA-2495）：逐条改、失败计数；批量启用跳过不可信且没写目录描述的（§5.3）并提示。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { SkillSummary, useSetBotSkillState } from "@sigla/skills";
import { skillNeedsCatalogDescription } from "@sigla/skills/shell";

import { notify } from "../../../../platform/feedback/feedback";

export interface SkillsBatch {
  readonly selecting: boolean;
  readonly picked: ReadonlySet<string>;
  readonly batching: boolean;
  readonly toggleSelecting: () => void;
  readonly togglePicked: (skillId: string) => void;
  readonly run: (enabled: boolean) => Promise<void>;
}

export function useSkillsBatch(
  all: readonly SkillSummary[] | undefined,
  setState: ReturnType<typeof useSetBotSkillState>,
): SkillsBatch {
  const { t, i18n } = useLingui();
  const [selecting, setSelecting] = useState(false);
  const [pickedIds, setPickedIds] = useState<readonly string[]>([]);
  const [batching, setBatching] = useState(false);
  const picked = new Set(pickedIds);

  const run = async (enabled: boolean) => {
    if (all === undefined || batching) return;
    const targets = all.filter((skill) => picked.has(skill.skillId));
    const runnable = targets.filter(
      (skill) => skill.enabled !== enabled && !(enabled && skillNeedsCatalogDescription(skill)),
    );
    const skipped = enabled
      ? targets.filter((skill) => skillNeedsCatalogDescription(skill)).length
      : 0;
    setBatching(true);
    let failed = 0;
    for (const skill of runnable) {
      try {
        await setState.mutateAsync({ skillId: skill.skillId, patch: { enabled } });
      } catch {
        failed += 1;
      }
    }
    setBatching(false);
    setSelecting(false);
    setPickedIds([]);
    if (failed > 0) {
      notify(t`Couldn’t update every skill. Check your connection and try again.`, "error");
    } else if (skipped > 0) {
      const count = skipped;
      notify(
        i18n._(
          msg({
            message: `${ph({ count })} unverified skills were skipped. Write a catalog description for each to turn it on.`,
          }),
        ),
        "info",
      );
    }
  };

  return {
    selecting,
    picked,
    batching,
    toggleSelecting: () => {
      setSelecting((current) => !current);
      setPickedIds([]);
    },
    togglePicked: (skillId) =>
      setPickedIds((current) =>
        current.includes(skillId) ? current.filter((id) => id !== skillId) : [...current, skillId],
      ),
    run,
  };
}
