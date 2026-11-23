import type { SkillActivityView } from "../../../domain/skills/skillAudit";
import type { SkillDetail, SkillScope, SkillSummary } from "../../../domain/skills/skillProtocol";
import type { SkillDraft } from "../../../domain/skills/skillRules";
import type { SkillApiTransport } from "./skillApiTransport";
import { libraryViewOf } from "./skillLibraryWire";

// Skill 库端点 · 库本身（SIGLA-2480 / 2485 / 2489）：列表与容量、详情、编辑器写入、库状态、最近活动、库级设置、硬删。

export interface SkillStatePatch {
  readonly enabled?: boolean;
  readonly scope?: SkillScope;
  readonly invocation?: SkillSummary["invocation"];
  /** 锁定（§8，SIGLA-2489）：bot 不能改。 */
  readonly locked?: boolean;
  /** 目录描述（§5.3）：null = 清掉。 */
  readonly catalogDescription?: string | null;
}

export function skillLibraryEndpoints(t: SkillApiTransport) {
  return {
    list: async () => libraryViewOf(await t.call((client) => client.skillsEndpoint())),
    get: async (skillId: string): Promise<SkillDetail> =>
      (await t.call((client) => client.skillEndpoint({ skillId }))).skill,
    create: async (draft: SkillDraft, changeNote: string): Promise<SkillDetail> =>
      (await t.call((client) => client.createSkillEndpoint({ ...draft, changeNote }))).skill,
    update: async (
      skillId: string,
      draft: SkillDraft,
      baseVersion: number,
      changeNote: string,
    ): Promise<SkillDetail> =>
      (
        await t.call((client) =>
          client.updateSkillEndpoint({ skillId, ...draft, baseVersion, changeNote }),
        )
      ).skill,
    /** 库状态：给哪项改哪项（启停 / 可见范围 / 调用方式）。 */
    setState: async (skillId: string, patch: SkillStatePatch): Promise<SkillDetail> =>
      (await t.call((client) => client.skillStateEndpoint({ skillId, ...patch }))).skill,
    activity: async (): Promise<readonly SkillActivityView[]> =>
      (await t.call((client) => client.skillActivityEndpoint())).activity,
    /** 库级设置（SIGLA-2489）：「允许 bot 写 skill」；回整个库视图。 */
    setSettings: async (settings: { readonly botWritesEnabled: boolean }) =>
      libraryViewOf(await t.call((client) => client.skillSettingsEndpoint(settings))),
    /**
     * 硬删（SIGLA-2485）：线程里的副本由服务端换成 `[skill removed]`；不存在 → `skill_not_found`。`cascade`（SIGLA-2491）= 同一事务连带撤销后代，
     * 某步被拒 → `revocation_failed`（连删除一起回滚）。
     */
    remove: async (skillId: string, cascade = false): Promise<void> => {
      await t.call((client) =>
        client.deleteSkillEndpoint(cascade ? { skillId, cascade: "1" } : { skillId }),
      );
    },
  };
}
