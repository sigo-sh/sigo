import { z } from "zod";

import type { SkillOrigin, SkillTrust, TaintSource } from "@sigla/agent-tooling";

import type { SkillPassthrough } from "./content/skillPassthrough";
import type { SkillReference } from "./content/skillReferences";
import type { SkillScanResult } from "./content/skillScan";
import type { OfficialCatalogStatus } from "./official/officialSkills";
import type { SkillDerivationView } from "./skillLineage";
import { SKILL_REQUIRED_LEVELS, type SkillRequiredConnection } from "./skillRequirements";
import { normalizeSkillText, SKILL_DESCRIPTION_MAX_CHARS, skillTextLength } from "./skillRules";

// Skill 库的线上契约（ADR-0307 §1 / §5.2 / §7.1）：库视图、请求体、写入失败码、Run 上的「已加载 skill 版本」。零运行时依赖之外只用 zod，
// 经 `.` 门进两壳、经 `/server` 门进 Worker。

/**
 * 调用方式（库状态，§1）：`model_and_owner` 模型按目录读、所有者也能点名（缺省）；`owner_only` 只能所有者 `/` 点名或被 Routine 引用——
 * 不进目录、`read_skill` 的 `query` 搜不到、按 name 也读不到。
 */
export const SKILL_INVOCATIONS = ["model_and_owner", "owner_only"] as const;
export type SkillInvocation = (typeof SKILL_INVOCATIONS)[number];

/** 可见范围同时指定的 bot 上限（一个所有者的 bot 数远低于它）。 */
export const SKILL_SCOPE_BOTS_MAX = 50;

/**
 * 可见范围（库状态，§1）：全部 bot（所有者新建的缺省）/ 指定 bot 集合。只决定进不进某个 bot 的目录，不管权限。指定集合因删 bot 变空时
 * skill 自动停用、集合留空（不退回全部 bot，§3.3），所有者重新指定或改成全部 bot 后再启用。
 */
export type SkillScope =
  { readonly mode: "all_bots" } | { readonly mode: "bots"; readonly botIds: readonly string[] };

/** 这个 bot 在可见范围里吗（只看范围，不看启停、调用方式与需要的连接）：库页 `?bot=` 筛选用。 */
export function skillVisibleToBot(skill: { readonly scope: SkillScope }, botId: string): boolean {
  return skill.scope.mode === "all_bots" || skill.scope.botIds.includes(botId);
}

/**
 * bot 编辑入口「Skills · N available」的 N：启用且这个 bot 在可见范围里的 skill 数。需要的连接按授予门控（服务端判），这里不算——它是
 * 「在库里给这个 bot 的」，不是「本 Run 目录里的」。
 */
export function skillsAvailableToBot(
  skills: readonly { readonly enabled: boolean; readonly scope: SkillScope }[],
  botId: string,
): number {
  return skills.filter((skill) => skill.enabled && skillVisibleToBot(skill, botId)).length;
}

/**
 * 启用前要先写目录描述吗（§5.3）：当前版本不可信且没有所有者亲写的目录描述——启用开关先让所有者写目录描述（服务端同口径拒
 * `catalog_description_required`）。
 */
export function skillNeedsCatalogDescription(skill: {
  readonly trust: SkillTrust;
  readonly catalogDescription: string | null;
}): boolean {
  return skill.trust === "untrusted" && skill.catalogDescription === null;
}

/** 库列表的一行（所有者视图）。 */
export interface SkillSummary {
  readonly skillId: string;
  readonly name: string;
  /** null = 没设标题（界面退回 name）。 */
  readonly title: string | null;
  readonly description: string;
  readonly enabled: boolean;
  /** 锁定（库状态，§8）：bot 的 `save_skill` 一律 `skill_locked`、不出卡；所有者自己照常改。 */
  readonly locked: boolean;
  readonly currentVersion: number;
  readonly invocation: SkillInvocation;
  readonly scope: SkillScope;
  /** 当前版本的需要的连接（按 connector 排序）。 */
  readonly requiredConnections: readonly SkillRequiredConnection[];
  /** 当前版本的信任（§5.1，污染来源集合空 = 可信）：不可信显示 Unverified 徽章。 */
  readonly trust: SkillTrust;
  /** 当前版本的来源种类（§7.1）。 */
  readonly origin: SkillOrigin;
  /**
   * 所有者亲写的目录描述（库状态，§5.3）；null = 没写。可信 skill 没写时目录用 description；不可信 skill 没写就不能启用，原文 description
   * 永不进目录与 `query`。
   */
  readonly catalogDescription: string | null;
  /** 最近一次被某个 Run 加载的时刻；null = 从未用过。 */
  readonly lastLoadedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 单份 skill（详情 / 编辑器）：当前版本的全部内容（参考资料按 path 排序）。 */
export interface SkillDetail extends SkillSummary {
  readonly body: string;
  readonly references: readonly SkillReference[];
  /** 当前版本的规范透传字段（SIGLA-2487）：编辑器不改，保存时原样带回；导出原样写出。 */
  readonly passthrough: SkillPassthrough;
  /** 当前版本的污染来源集合（详情页「来源与信任」面板；导入的是 `skill_import`）。 */
  readonly taintSources: readonly TaintSource[];
  /**
   * 当前版本的派生自（§7.1 / §7.4，SIGLA-2491）：写入它的 Run 当时加载过的 skill 版本；被删的 skill 只剩 id + 版本 + hash 快照（label 为 null）。
   */
  readonly derivedFrom: readonly SkillDerivationView[];
  /** 当前版本写入时的扫描结论（§5.5）；null = 本票之前写入、没扫过。 */
  readonly scan: SkillScanResult | null;
}

// 库级配额（ADR-0307 §3.2，代码常量，过评审才能改）。
/** 所有者 skill 数量上限；官方引用条目不计。 */
export const SKILL_COUNT_LIMIT = 100;
/** 各所有者 skill 当前版本内容（正文 + 参考资料）的逻辑总量上限（字符，不按去重；历史不计）。 */
export const SKILL_CONTENT_CHARS_LIMIT = 5_000_000;
/** 物理存储上限：`skill_blobs` 去重后字节，含全部历史；所有者不可见（超限先裁旧版本内容）。 */
export const SKILL_STORAGE_BYTES_LIMIT = 100 * 1024 * 1024;

export const SKILL_QUOTA_KINDS = ["count", "content_chars", "storage_bytes"] as const;
export type SkillQuotaKind = (typeof SKILL_QUOTA_KINDS)[number];

/** `skill_quota_exceeded` 的四项：哪项 / 上限 / 现用 / 本次需要。 */
export interface SkillQuotaExceeded {
  readonly kind: SkillQuotaKind;
  readonly limit: number;
  readonly used: number;
  readonly needed: number;
}

/** 库页底部容量行（所有者可见的两项；物理存储不对所有者显示）。 */
export interface SkillLibraryUsage {
  readonly count: number;
  readonly countLimit: number;
  readonly contentChars: number;
  readonly contentCharsLimit: number;
}

/**
 * 所有者库里的官方引用条目（ADR-0307 §10，SIGLA-2494）：只存 key + 库状态（启停、可见范围、调用方式），正文现读平台目录、始终跟随最新；不可编辑、
 * 不进版本表、不计数量配额、不可直接导出。`skillId` = `official-<key>`（由 key 派生）。
 */
export interface OfficialSkillEntry {
  readonly skillId: string;
  readonly key: string;
  readonly enabled: boolean;
  /** 平台已下线：不进目录、引用不可解析，界面标「已下线」、只留复制为我的与移除。 */
  readonly retired: boolean;
  readonly invocation: SkillInvocation;
  readonly scope: SkillScope;
  /** 平台最新版本号（跟随最新）。 */
  readonly latestVersion: number;
  readonly lastLoadedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 官方目录的一项（库页「官方目录」：Add / Added / Name in use）：在架（未下线）的官方 skill 与它对本所有者的状态。 */
export interface OfficialCatalogItem {
  readonly key: string;
  readonly latestVersion: number;
  readonly status: OfficialCatalogStatus;
}

/** 官方条目一版的只读内容（详情 Content tab；复制为我的的预览）。 */
export interface OfficialSkillContentView {
  readonly key: string;
  readonly version: number;
  readonly description: string;
  readonly body: string;
  readonly references: readonly SkillReference[];
}

/**
 * `POST /skills/official/:key/copy { title }`（§10 复制为我的）：`title` = 官方标题在所有者当前语言的译文（壳按 lingui 翻好），≤ 60 字符；name 由服务端
 * 按 `my-<key>`（占用递增 `-2`）定。
 */
export const OfficialSkillCopyRequestSchema = z.strictObject({ title: z.string().max(256) });
export type OfficialSkillCopyRequest = z.infer<typeof OfficialSkillCopyRequestSchema>;

/** 官方条目写入失败：没有这个官方 skill / 库里没有这个条目 / 指定了本所有者没有的 bot / 因重名不能添加 / 已下线不能添加或启用。 */
export type OfficialSkillWriteError =
  "official_skill_not_found" | "invalid_scope" | "name_in_use" | "official_skill_retired";

export interface SkillLibrarySnapshot {
  readonly skills: readonly SkillSummary[];
  /** 库里的官方引用条目（按 key 排序）。 */
  readonly official: readonly OfficialSkillEntry[];
  /** 官方目录（在架的全部官方 skill + 对本所有者的状态）。 */
  readonly officialCatalog: readonly OfficialCatalogItem[];
  readonly usage: SkillLibraryUsage;
  /** 所有者级开关「允许 bot 写 skill」（§8，库页菜单，缺省开）。 */
  readonly botWritesEnabled: boolean;
}

/** `PUT /skills/settings`：库级设置（目前只有「允许 bot 写 skill」）。 */
export const SkillLibrarySettingsSchema = z.strictObject({ botWritesEnabled: z.boolean() });
export type SkillLibrarySettings = z.infer<typeof SkillLibrarySettingsSchema>;

/**
 * 版本的写入者（§7.1）：所有者；或 bot（id + 显示名快照，删 bot 后仍可显示）。`conversationDeleted` = 写它的线程已不在（删 bot 连带删线程，
 * 或线程 id 与该 bot 现在的线程对不上），界面显示「来自已删除的对话」（§3.3）。
 */
export type SkillVersionActor =
  | { readonly kind: "owner" }
  | {
      readonly kind: "bot";
      readonly botId: string;
      readonly botName: string | null;
      readonly conversationDeleted: boolean;
    };

/** History tab 的一行（§7.1 版本元数据，不含内容）。 */
export interface SkillVersionSummary {
  readonly version: number;
  readonly parentVersion: number | null;
  readonly origin: SkillOrigin;
  readonly actor: SkillVersionActor;
  readonly createdAt: string;
  /** 只给所有者看，永不进模型上下文。 */
  readonly changeNote: string | null;
  readonly trust: SkillTrust;
  /** `origin = restore` 时复制的目标版本。 */
  readonly restoredFrom: number | null;
  /** 内容已被保留策略裁掉（§7.2）：元数据还在，界面显示「内容已清理」，不能 View / Compare / Restore。 */
  readonly contentPruned: boolean;
}

/** 硬删回执（§3.3）：删了几个版本（官方引用条目没有版本，为 0）。 */
export interface SkillHardDeleted {
  readonly skillId: string;
  readonly versions: number;
}

/** 一个版本的全部内容（History 的 View / Compare / 恢复预览；聊天里点名 chip 也用它）。 */
export interface SkillVersionContent {
  readonly name: string;
  readonly title: string | null;
  readonly version: number;
  readonly description: string;
  readonly body: string;
  readonly references: readonly SkillReference[];
}

/** 新建 / 编辑提交体：线上只挡形状与粗上限，字段规则以 `validateSkillDraft` 为准（DO 内复验）。 */
const DraftFields = {
  name: z.string().max(256),
  title: z.string().max(256),
  description: z.string().max(4096),
  body: z.string().max(64_000),
  /** 参考资料（§2）：线上粗上限，数量 / 单个 / 整份上限与路径规则以 `validateSkillDraft` 为准。缺省 = 没有。 */
  references: z
    .array(z.strictObject({ path: z.string().max(256), content: z.string().max(200_000) }))
    .max(32)
    .default([]),
  /** 需要的连接（§6.1）：线上粗上限，数量 / 形状以 `validateSkillDraft` 为准，是否官方目录 connector 由 DO 判。缺省 = 没有。 */
  requiredConnections: z
    .array(z.strictObject({ connector: z.string().max(128), level: z.enum(SKILL_REQUIRED_LEVELS) }))
    .max(32)
    .default([]),
  /**
   * 规范透传字段（SIGLA-2487）：编辑器原样带回详情里的值；缺省 = 没有。线上粗上限，规则以 `validateSkillDraft` 为准。
   */
  passthrough: z
    .strictObject({
      license: z.string().max(4096).nullable(),
      compatibility: z.string().max(4096).nullable(),
      metadata: z.record(z.string().max(256), z.string().max(4096)),
    })
    .optional(),
};

/** 编辑器 Change note（§7.1）：可选，≤ 280 字符；不算版本内容（不进 hash），只给所有者看。空串 = 没写。 */
export const SKILL_CHANGE_NOTE_MAX_CHARS = 280;
const ChangeNoteField = {
  changeNote: z
    .string()
    .max(SKILL_CHANGE_NOTE_MAX_CHARS)
    .refine((note) => !note.includes("\u0000"), { message: "no NUL" })
    .optional(),
};

export const SkillCreateRequestSchema = z.strictObject({ ...DraftFields, ...ChangeNoteField });
export type SkillCreateRequest = z.infer<typeof SkillCreateRequestSchema>;

/** 编辑带 `baseVersion`（§7.1 并发）：不等于当前版本即拒、返回当前版本，不做自动合并。 */
export const SkillUpdateRequestSchema = z.strictObject({
  ...DraftFields,
  ...ChangeNoteField,
  baseVersion: z.int().min(1),
});
export type SkillUpdateRequest = z.infer<typeof SkillUpdateRequestSchema>;

/**
 * 恢复（§7.3）：把仍有内容的 `version` 复制成新版本；`baseVersion` 同编辑（不等于当前版本即拒）。undo = 恢复到当前版本的父版本。
 */
export const SkillRestoreRequestSchema = z.strictObject({
  version: z.int().min(1),
  baseVersion: z.int().min(1),
});
export type SkillRestoreRequest = z.infer<typeof SkillRestoreRequestSchema>;

const SkillScopeSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("all_bots") }),
  z.strictObject({
    mode: z.literal("bots"),
    botIds: z.array(z.string().min(1).max(64)).min(1).max(SKILL_SCOPE_BOTS_MAX),
  }),
]);

/**
 * 库状态（不出版本，§7.1）：启停、可见范围、调用方式，给哪个改哪个（至少一个）。每项变化写一条所有者级审计（§7.5）。指定 bot 集合必须非空，
 * 且都是本所有者现有的 bot（DO 判，不认识的整体拒）。
 */
export const SkillStateRequestSchema = z
  .strictObject({
    enabled: z.boolean().optional(),
    scope: SkillScopeSchema.optional(),
    invocation: z.enum(SKILL_INVOCATIONS).optional(),
    /** 锁定（§8）：锁定后 bot 不能改它（`skill_locked`）。 */
    locked: z.boolean().optional(),
    /**
     * 目录描述（§5.3）：所有者亲写；null = 清掉（可信 skill 回到用 description；不可信且启用着的同一事务自动停用）。规则以
     * `normalizeCatalogDescription` 为准（DO 内复验）。
     */
    catalogDescription: z.string().max(4096).nullable().optional(),
  })
  .refine(
    (patch) =>
      patch.enabled !== undefined ||
      patch.scope !== undefined ||
      patch.invocation !== undefined ||
      patch.locked !== undefined ||
      patch.catalogDescription !== undefined,
    { message: "give enabled, scope, invocation, locked or catalogDescription" },
  );
export type SkillStateRequest = z.infer<typeof SkillStateRequestSchema>;

/**
 * 库状态写入被拒：skill 不存在 / 指定了本所有者没有的 bot / 目录描述不合规（空、超 1024、NUL、非 UTF-8）/ 不可信 skill 没有所有者亲写的
 * 目录描述却要启用（§5.3）。
 */
export type SkillStateError =
  | "skill_not_found"
  | "invalid_scope"
  | "invalid_catalog_description"
  | "catalog_description_required";

/** 目录描述规则（§5.3）：同 description（1–1024 码点、文本卫生、单行字段去首尾空白）。不合规 → null。 */
export function normalizeCatalogDescription(raw: string): string | null {
  const hygiene = normalizeSkillText(raw);
  if (!hygiene.ok) return null;
  const text = hygiene.text.trim();
  return text === "" || skillTextLength(text) > SKILL_DESCRIPTION_MAX_CHARS ? null : text;
}

/** 删 bot 时因指定集合变空被自动停用的 skill（§3.3）：`DELETE /bots/:botId` 回执带上，壳据此给站内提示。 */
export interface SkillAutoDisabled {
  readonly skillId: string;
  readonly name: string;
  readonly title: string | null;
}

export const SKILL_WRITE_ERRORS = [
  "invalid_draft",
  "invalid_import",
  "skill_scan_rejected",
  "name_taken",
  "skill_changed",
  "skill_not_found",
  "skill_quota_exceeded",
  "invalid_scope",
  "skill_version_unavailable",
] as const;
export type SkillWriteError = (typeof SKILL_WRITE_ERRORS)[number];

/** 上传文件名上限（污染来源记原文件名 + 包 SHA-256，`ref` 共 256 码点）。 */
export const SKILL_UPLOAD_FILE_NAME_MAX_CHARS = 180;

/**
 * 导入（§2）：粘贴（SIGLA-2486）给 `text` = SKILL.md 全文；上传（SIGLA-2487）给 `file` = 原文件名 + 原始字节的 base64（`.md` / `.zip` /
 * `.skill`，DO 内用两壳同一份 `parseSkillUpload` 复验）。`name` = 预览里改过的名字（缺省用文件里的）；`overwrite` = 覆盖同名生成新版本（带
 * `baseVersion`，同编辑的并发规则）。落库一律 `origin = import`、不可信；新建停用，覆盖则按 §7.6 不变量（无目录描述即停用）。
 */
const ImportTarget = {
  name: z.string().max(256).optional(),
  overwrite: z
    .strictObject({ skillId: z.string().min(1).max(64), baseVersion: z.int().min(1) })
    .optional(),
};
export const SkillImportRequestSchema = z.union([
  z.strictObject({ text: z.string().max(1_100_000), ...ImportTarget }),
  z.strictObject({
    file: z.strictObject({
      name: z.string().min(1).max(SKILL_UPLOAD_FILE_NAME_MAX_CHARS),
      // base64 是原字节的 4/3：1 MB 上限对应约 1.34M 字符，线上粗挡；字节上限以 `SKILL_ARCHIVE_MAX_BYTES` 为准（DO 内判）
      base64: z.string().max(1_400_000),
    }),
    ...ImportTarget,
  }),
]);
export type SkillImportRequest = z.infer<typeof SkillImportRequestSchema>;

export function skillDisplayLabel(skill: {
  readonly name: string;
  readonly title: string | null;
}): string {
  return skill.title ?? skill.name;
}

/** `PATCH /skills/official/:key/state`：官方条目只有启停 / 可见范围 / 调用方式（§10）。 */
export const OfficialSkillStateRequestSchema = z
  .strictObject({
    enabled: z.boolean().optional(),
    scope: SkillScopeSchema.optional(),
    invocation: z.enum(SKILL_INVOCATIONS).optional(),
  })
  .refine(
    (patch) =>
      patch.enabled !== undefined || patch.scope !== undefined || patch.invocation !== undefined,
    { message: "give enabled, scope or invocation" },
  );
export type OfficialSkillStateRequest = z.infer<typeof OfficialSkillStateRequestSchema>;

/**
 * 平台规则「先做一次 → 存成 skill → 再自动化」（ADR-0307 §9.5，英文，进 `PLATFORM_RULES` 段）：只在所有者有可用 skill 或开着「允许 bot 写 skill」时进
 * （没有 skill 的所有者 prompt 逐字不变，ADR-0370：绑定只靠 task 里点名，不再是 Routine 的结构化引用）。
 */
export const SKILL_ROUTINE_PLATFORM_RULE =
  "When the user asks you to automate something you just did for them (run it on a schedule or when a condition fires), first save the method as a skill (or reuse a matching skill), then propose a routine whose task names that skill; the routine's task only says when to run, which skill to use and the scope of each run.";
