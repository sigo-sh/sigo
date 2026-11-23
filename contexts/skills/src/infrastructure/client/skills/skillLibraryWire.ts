import type { EndpointResult } from "@sigla/contract-kit";

import type { skillsEndpoint } from "../../../contract/skillEndpoints";
import { officialSkill } from "../../../domain/skills/official/officialSkills";
import type {
  OfficialCatalogItem,
  OfficialSkillEntry,
  SkillLibraryUsage,
  SkillSummary,
} from "../../../domain/skills/skillProtocol";

// 库快照（SIGLA-2482 / 2484 / 2494）：所有者 skill + 库里的官方引用条目 + 官方目录状态 + 容量行 + 库级设置。线上形状由
// `@sigla/bot/contract` 派生（SIG-228）；这里只按本端认识的官方 skill 收窄（新平台上架、壳还没更新的 key 丢掉）。

/** 库列表 + 容量行。 */
export interface SkillLibraryView {
  readonly skills: readonly SkillSummary[];
  /** 库里的官方引用条目（SIGLA-2494）。 */
  readonly official: readonly OfficialSkillEntry[];
  /** 官方目录（SIGLA-2494）。 */
  readonly officialCatalog: readonly OfficialCatalogItem[];
  readonly usage: SkillLibraryUsage | null;
  /** 「允许 bot 写 skill」（SIGLA-2489）。 */
  readonly botWritesEnabled: boolean;
}

/** 本端认识这个官方 key（官方目录随壳发版）。 */
export function knownOfficial(key: string): boolean {
  return officialSkill(key) !== null;
}

export function libraryViewOf(snapshot: EndpointResult<typeof skillsEndpoint>): SkillLibraryView {
  return {
    skills: snapshot.skills,
    official: snapshot.official.filter((entry) => knownOfficial(entry.key)),
    officialCatalog: snapshot.officialCatalog.filter((item) => knownOfficial(item.key)),
    usage: snapshot.usage,
    botWritesEnabled: snapshot.botWritesEnabled,
  };
}
