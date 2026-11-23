import { z } from "zod";

// Skill 的共享词表（ADR-0327 §1，SIG-234 从 `@sigla/skills` 下沉）：Run 的已加载 skill 版本、写意图随身的在场 skill、聊天帧点名与消息上钉住的
// 版本引用。核心（Run 记录 / 审批快照 / 线程副本）、skills、connectors、trade-execution 共用同一份，不各抄一遍。零运行时依赖（仅 zod）。

/** 版本来源种类（ADR-0307 §7.1）。 */
export const SKILL_ORIGINS = [
  "owner_edit",
  "import",
  "bot_write",
  "copy_official",
  "restore",
  "cascade_revoke",
] as const;
export type SkillOrigin = (typeof SKILL_ORIGINS)[number];

/** 版本信任（ADR-0307 §5.1）：污染来源集合空 = 可信。 */
export const SKILL_TRUSTS = ["trusted", "untrusted"] as const;
export type SkillTrust = (typeof SKILL_TRUSTS)[number];

/**
 * 已加载项的来源种类：所有者版本的 {@link SKILL_ORIGINS}，外加 `official` = 官方 skill 的一个平台版本（SIGLA-2494：`skillId` 是官方条目 id
 * `official-<key>`，`version` 是平台版本，恒可信）。
 */
export const LOADED_SKILL_ORIGINS = [...SKILL_ORIGINS, "official"] as const;
export type LoadedSkillOrigin = (typeof LOADED_SKILL_ORIGINS)[number];

/**
 * Run 的已加载 skill 版本集合的一项（ADR-0307 §5.2）：每个 Run 的溯源记录，驱动 `lastLoadedAt` 与回复末尾的「Used skills」行；不参与下一 Run
 * 的上下文注入。官方 skill 记官方条目 id（`official-<key>`，由 key 派生）+ 平台版本、`origin = official`（SIGLA-2494）。
 */
export const LoadedSkillVersionSchema = z.strictObject({
  skillId: z.string().min(1).max(64),
  version: z.int().min(1),
  trust: z.enum(SKILL_TRUSTS),
  origin: z.enum(LOADED_SKILL_ORIGINS),
});
export type LoadedSkillVersion = z.infer<typeof LoadedSkillVersionSchema>;

export const LoadedSkillVersionsSchema = z.array(LoadedSkillVersionSchema).max(64);

/** 同一 skill 同一版本只记一次，按首次加载保序。 */
export function mergeLoadedSkills(
  current: readonly LoadedSkillVersion[],
  added: readonly LoadedSkillVersion[],
): LoadedSkillVersion[] {
  const merged = [...current];
  for (const item of added) {
    if (!merged.some((seen) => seen.skillId === item.skillId && seen.version === item.version)) {
      merged.push(item);
    }
  }
  return merged;
}

/** 「skill@版本」键（Run 摘要投影按它查显示名）。 */
export function skillVersionKey(skillId: string, version: number): string {
  return `${skillId}@${String(version)}`;
}

// 在场 skill（ADR-0307 §6.3）：写意图快照字段 `skillsInContext`——生成这个写意图时影响过模型的 skill 版本集合。由 harness 算、随审批落库、
// 由意图结构渲染；模型的入参碰不到它（不进 `intentHash`，同污染来源）。

/** 一项与 Run 的已加载 skill 版本同形：`{ skillId, version, trust, origin }`。 */
export type SkillInContext = LoadedSkillVersion;

/** 三路并集的上限：Run 侧已加载集合 ≤ 64，加上投影里更早 Run 的读取结果，留一倍余量；超出的按先后截掉（只影响展示，不影响信任判定）。 */
export const SKILLS_IN_CONTEXT_MAX = 128;

export const SkillsInContextSchema = z.array(LoadedSkillVersionSchema).max(SKILLS_IN_CONTEXT_MAX);

/**
 * 客户端解码写 tool 输出里的 `skillsInContext`：坏项跳过（只读展示，不因一项坏形状整块失败）；缺键 / 老服务端 → 空。
 */
export function parseSkillsInContext(value: unknown): SkillInContext[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): SkillInContext[] => {
    const parsed = LoadedSkillVersionSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

// 所有者 `/` 点名 skill 的线上契约（ADR-0307 §4.4）：聊天帧 body 的 `skillMentions` 只带 skill id；服务端钉住发送那一刻的当前版本，重建成消息
// `metadata.skillRefs = [{ skillId, version }]`——线程回放（含 chip）与模型投影共用。

/** 聊天帧 body 里点名 skill 的字段名（与 `attachments` 同层）。 */
export const CHAT_SKILL_MENTIONS_FIELD = "skillMentions";

/** 落在用户消息 `metadata` 里的键：服务端钉住版本后的点名列表。 */
export const MESSAGE_SKILL_REFS_METADATA_KEY = "skillRefs";

/** 一条消息至多点名几个 skill。 */
export const MAX_SKILL_MENTIONS = 3;

/** skill id 的字面形状。 */
export const SKILL_ID_PATTERN = /^[0-9A-Za-z-]{1,64}$/;

export const SkillRefSchema = z.strictObject({
  skillId: z.string().regex(SKILL_ID_PATTERN),
  version: z.int().min(1),
});
export type SkillRef = z.infer<typeof SkillRefSchema>;
