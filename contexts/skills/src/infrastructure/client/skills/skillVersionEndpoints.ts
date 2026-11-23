import { isRecord } from "@sigla/shared-kernel/server";

import {
  skillRevocationStepOf,
  type SkillRevocationPreview,
  type SkillRevocationResult,
  type SkillRevocationRoot,
  type SkillRevocationStep,
} from "../../../domain/skills/skillLineage";
import type { SkillDetail, SkillVersionSummary } from "../../../domain/skills/skillProtocol";
import type { SkillWriteOutcome } from "../../../domain/skills/usage/skillWriteProtocol";
import type { SkillApiTransport } from "./skillApiTransport";
import type { SkillPinnedVersionView } from "./skillWireDecoders";

// Skill 库端点 · 版本与谱系（SIGLA-2484 / 2489 / 2491）：History、钉住版本只读内容、恢复 / undo、bot 自写撤销、级联撤销预览与落地。

export function skillVersionEndpoints(t: SkillApiTransport) {
  return {
    /** History（新的在前）。 */
    versions: async (skillId: string): Promise<readonly SkillVersionSummary[]> =>
      (await t.call((client) => client.skillVersionsEndpoint({ skillId }))).versions,
    /** 钉住版本的只读内容；skill 已删 / 版本被裁剪 → `skill_not_found`。 */
    version: async (skillId: string, version: number): Promise<SkillPinnedVersionView> =>
      (await t.call((client) => client.skillVersionEndpoint({ skillId, version }))).version,
    /** 恢复到 `version`（复制成新版本）；undo = 恢复到父版本。 */
    restore: async (skillId: string, version: number, baseVersion: number): Promise<SkillDetail> =>
      (await t.call((client) => client.restoreSkillEndpoint({ skillId, version, baseVersion })))
        .skill,
    /**
     * 撤销 bot 的一次自写（SIGLA-2489，回执上的 Undo，按那张审批找）：回撤销后的结果；写的那一版已不是当前版本 → `skill_changed`。
     */
    undoWrite: async (approvalId: string): Promise<SkillWriteOutcome> =>
      (await t.call((client) => client.undoSkillWriteEndpoint({ approvalId }))).result,
    /** 级联撤销预览（SIGLA-2491，ADR-0307 §7.4）：只读；根 skill 不存在 → `skill_not_found`。 */
    previewRevocation: async (root: SkillRevocationRoot): Promise<SkillRevocationPreview> =>
      (await t.call((client) => client.previewSkillRevocationEndpoint({ root }))).preview,
    /**
     * 级联撤销落地（§7.4）：带预览里看到的各步，服务端事务里重解比对；变了 → `revocation_changed`（错误里带新预览）。
     */
    revoke: async (
      root: SkillRevocationRoot,
      expected: readonly SkillRevocationStep[],
    ): Promise<SkillRevocationResult> =>
      (
        await t.call((client) =>
          client.revokeSkillsEndpoint({ root, expected: expected.map(skillRevocationStepOf) }),
        )
      ).revocation,
  };
}
