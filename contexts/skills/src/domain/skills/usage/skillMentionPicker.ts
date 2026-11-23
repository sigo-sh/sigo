import { officialSkill, officialSkillLatest } from "../official/officialSkills";
import { skillVisibleToBot, type OfficialSkillEntry, type SkillSummary } from "../skillProtocol";
import {
  skillRequirementsMet,
  type SkillGrantLevel,
  type SkillRequiredConnection,
  type SkillRequiredLevel,
} from "../skillRequirements";

// `/` 技能候选（SIGLA-2483，ADR-0307 §4.4；SIG-249 起草稿 / 区间归 `@sigla/chat-kernel` 的 composer）：
// 列本 bot 可见、启用的 skill（含仅点名的与官方条目），需要的连接不满足的标出来。纯函数，两壳共用。

export interface SkillConnectionGrantView {
  readonly connectorId: string;
  readonly status: string;
  readonly grants: readonly { readonly botId: string; readonly level: SkillGrantLevel }[];
}

/** 两个授予级别里更高的那个（`read` < `write`）。 */
function maxGrantLevel(a: SkillRequiredLevel, b: SkillRequiredLevel): SkillRequiredLevel {
  return a === "write" || b === "write" ? "write" : "read";
}

/** 输入流里的一段文字或一枚技能芯片。芯片是原子的，文字段之间可以插芯片。 */
export function botConnectorGrantsOfViews(
  connections: readonly SkillConnectionGrantView[],
  botId: string,
): Record<string, { level: SkillRequiredLevel }> {
  const grants: Record<string, { level: SkillRequiredLevel }> = {};
  for (const connection of connections) {
    if (connection.status === "disconnected") continue;
    const level = connection.grants.find((grant) => grant.botId === botId)?.level ?? "off";
    if (level === "off") continue;
    const current = grants[connection.connectorId];
    grants[connection.connectorId] = {
      level: current === undefined ? level : maxGrantLevel(current.level, level),
    };
  }
  return grants;
}

export interface MentionableSkill {
  readonly skillId: string;
  readonly name: string;
  readonly title: string | null;
  readonly description: string;
  /** 选择那一刻库里的当前版本（乐观 chip 用；服务端钉发送那一刻的）。 */
  readonly version: number;
  readonly ownerOnly: boolean;
  /** 需要、但本 bot 此刻没有满足的连接：非空 = 置灰不可选。 */
  readonly unmet: readonly SkillRequiredConnection[];
  /** 官方条目（SIGLA-2494）的 key：壳按它显示本地化标题；所有者 skill → null。 */
  readonly officialKey: string | null;
}

/**
 * 候选：启用、本 bot 在可见范围里的 skill（含仅点名的）与官方条目（SIGLA-2494）；按查询（name / 标题子串，不区分大小写）筛，name 字典序。需要的
 * 连接不满足的也列出，`unmet` 非空，界面置灰并说明。
 */
export function mentionableSkillsOf(
  skills: readonly SkillSummary[],
  botId: string,
  grants: Readonly<Record<string, { readonly level: SkillRequiredLevel }>>,
  query: string,
  official: readonly OfficialSkillEntry[] = [],
): MentionableSkill[] {
  const needle = query.toLowerCase();
  const owned = skills
    .filter((skill) => skill.enabled && skillVisibleToBot(skill, botId))
    .map((skill): MentionableSkill => ({
      skillId: skill.skillId,
      name: skill.name,
      title: skill.title,
      description: skill.description,
      version: skill.currentVersion,
      ownerOnly: skill.invocation === "owner_only",
      unmet: skill.requiredConnections.filter((item) => !skillRequirementsMet([item], grants)),
      officialKey: null,
    }));
  // 官方条目（SIGLA-2494，ADR-0307 §10）：启用、可见、未下线；跟随最新（版本 = 平台最新版），恒无需要的连接
  const officials = official
    .filter((entry) => entry.enabled && !entry.retired && skillVisibleToBot(entry, botId))
    .flatMap((entry): MentionableSkill[] => {
      const latest = officialSkillLatest(entry.key);
      return latest === null
        ? []
        : [
            {
              skillId: entry.skillId,
              name: entry.key,
              title: officialSkill(entry.key)?.title ?? null,
              description: latest.description,
              version: latest.version,
              ownerOnly: entry.invocation === "owner_only",
              unmet: [],
              officialKey: entry.key,
            },
          ];
    });
  return [...owned, ...officials]
    .filter(
      (skill) =>
        needle === "" ||
        skill.name.toLowerCase().includes(needle) ||
        (skill.title ?? "").toLowerCase().includes(needle),
    )
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
