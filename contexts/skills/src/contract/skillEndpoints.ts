import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { API_BASE } from "./base";
import {
  officialSkillCopyInputSchema,
  officialSkillStateInputSchema,
  skillCreateInputSchema,
  skillImportInputSchema,
  skillRestoreInputSchema,
  skillRevocationInputSchema,
  skillRevocationRootInputSchema,
  skillSettingsInputSchema,
  skillStateInputSchema,
  skillUpdateInputSchema,
} from "./skillInputs";
import {
  officialSkillContentViewSchema,
  officialSkillEntrySchema,
  skillActivityViewSchema,
  skillDetailSchema,
  skillLibrarySnapshotSchema,
  skillRevocationPreviewSchema,
  skillRevocationStepViewSchema,
  skillVersionContentSchema,
  skillVersionSummarySchema,
  skillWriteOutcomeSchema,
} from "./skillViews";

const skillId = z.string();

/**
 * Skill 库（SIGLA-2480，ADR-0307 §11），挂在 `/v1`：所有者的编辑器入口。写入一律 `owner_edit`（可信）；导入 / 恢复 / bot 自写的撤销与开关
 * 见各端点。失败体恒 `{ error }`（大写码），附带：`INVALID_DRAFT`（422）+ `issues`；`NAME_TAKEN`（409，导入新建撞名另带
 * `suggestedName`）；`SKILL_CHANGED`（409）+ `currentVersion` + `skill`；`SKILL_QUOTA_EXCEEDED`（422）+ `quota`；`SKILL_SCAN_REJECTED`
 *（422）+ `findings`；`INVALID_IMPORT`（422）+ `issue`；`REVOCATION_CHANGED`（409）+ `preview`。导出（`/skills/export`、
 * `/skills/:skillId/export`）成功体是文件本身，豁免契约挂载。
 */

const T = "2026-11-20T00:00:00.000Z";

const SKILL_ID = "8f9a0b1c-2d3e-4f4a-9b5c-6d7e8f9a0b1c";

const SAVE_ERRORS = [
  "INVALID_DRAFT",
  "NAME_TAKEN",
  "SKILL_CHANGED",
  "SKILL_QUOTA_EXCEEDED",
  "SKILL_NOT_FOUND",
  "SKILL_VERSION_UNAVAILABLE",
  "SKILL_SCAN_REJECTED",
  "INVALID_IMPORT",
] as const;

const OFFICIAL_ERRORS = [
  "OFFICIAL_SKILL_NOT_FOUND",
  "INVALID_SCOPE",
  "NAME_IN_USE",
  "OFFICIAL_SKILL_RETIRED",
] as const;

const EXAMPLE_LIBRARY = {
  skills: [],
  official: [],
  officialCatalog: [],
  usage: { count: 0, countLimit: 50, contentChars: 0, contentCharsLimit: 200_000 },
  botWritesEnabled: true,
} satisfies z.input<typeof skillLibrarySnapshotSchema>;

const EXAMPLE_OFFICIAL_ENTRY = {
  skillId: "official:market-brief",
  key: "market-brief",
  enabled: true,
  retired: false,
  invocation: "model_and_owner",
  scope: { mode: "all_bots" },
  latestVersion: 1,
  lastLoadedAt: null,
  createdAt: T,
  updatedAt: T,
} satisfies z.input<typeof officialSkillEntrySchema>;

export const EXAMPLE_SKILL_DETAIL = {
  body: "When asked about funding, compare the last 8 hours.",
  references: [],
  passthrough: { license: null, compatibility: null, metadata: {} },
  taintSources: [],
  derivedFrom: [],
  scan: { rulesetVersion: 1, verdict: "clean", findings: [] },
  skillId: SKILL_ID,
  name: "funding-check",
  title: "Funding check",
  description: "Compare funding rates.",
  enabled: true,
  locked: false,
  currentVersion: 1,
  invocation: "model_and_owner",
  scope: { mode: "all_bots" },
  requiredConnections: [],
  trust: "trusted",
  origin: "owner_edit",
  catalogDescription: null,
  lastLoadedAt: null,
  createdAt: T,
  updatedAt: T,
} satisfies z.input<typeof skillDetailSchema>;

const DRAFT = {
  name: "funding-check",
  title: "Funding check",
  description: "Compare funding rates.",
  body: EXAMPLE_SKILL_DETAIL.body,
};

const officialKey = z.string();

const skillPath = `${API_BASE}/skills/:skillId` as const;

const officialPath = `${API_BASE}/skills/official/:key` as const;

const saved = z.object({ skill: skillDetailSchema, versionCreated: z.boolean() });

const SAVED_EXAMPLE = { skill: EXAMPLE_SKILL_DETAIL, versionCreated: true };

/** 库视图：所有者 skill、库里的官方条目、官方目录、容量与「允许 bot 写 skill」。 */
export const skillsEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/skills`,
  request: z.strictObject({}),
  response: skillLibrarySnapshotSchema,
  errors: [],
  examples: [{ name: "empty", request: {}, response: EXAMPLE_LIBRARY }],
});

export const createSkillEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/skills`,
  request: skillCreateInputSchema,
  response: saved,
  status: 201,
  errors: SAVE_ERRORS,
  examples: [{ name: "create", request: DRAFT, response: SAVED_EXAMPLE }],
});

/** 粘贴（`text`）或上传（`file`）导入（SIGLA-2486 / 2487）：落库停用、不可信。 */
export const importSkillEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/skills/import`,
  request: skillImportInputSchema,
  response: saved,
  status: 201,
  errors: SAVE_ERRORS,
  examples: [
    {
      name: "paste",
      request: { text: "---\nname: funding-check\n---\nBody" },
      response: {
        skill: { ...EXAMPLE_SKILL_DETAIL, enabled: false, trust: "untrusted", origin: "import" },
        versionCreated: true,
      },
    },
  ],
});

/** 库级设置「允许 bot 写 skill」（SIGLA-2489）：回整个库视图。 */
export const skillSettingsEndpoint = defineEndpoint({
  method: "PUT",
  path: `${API_BASE}/skills/settings`,
  request: skillSettingsInputSchema,
  response: skillLibrarySnapshotSchema,
  errors: [],
  examples: [
    {
      name: "off",
      request: { botWritesEnabled: false },
      response: { ...EXAMPLE_LIBRARY, botWritesEnabled: false },
    },
  ],
});

/**
 * 撤销 bot 的一次自写（回执上的 Undo，SIGLA-2489）：回带 `undoneAt` 的结果。审批不是成功的自写 → 404 `APPROVAL_NOT_FOUND`；已撤销过 →
 * 409 `ALREADY_UNDONE`；写的那一版已不是当前版本 → 409 `SKILL_CHANGED`。
 */
export const undoSkillWriteEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/skills/undo`,
  request: z.strictObject({ approvalId: z.string() }),
  response: z.object({ result: skillWriteOutcomeSchema }),
  errors: ["APPROVAL_NOT_FOUND", "ALREADY_UNDONE", "SKILL_CHANGED"],
  examples: [
    {
      name: "undo a create",
      request: { approvalId: "approval-1" },
      response: {
        result: {
          ok: true,
          change: {
            kind: "created",
            skillId: SKILL_ID,
            name: "funding-check",
            title: "Funding check",
            version: 1,
            parentVersion: null,
            changeNote: "",
            fields: [],
          },
          undoneAt: T,
          message: "Undone.",
        },
      },
    },
  ],
});

/** 级联撤销预览（SIGLA-2491，ADR-0307 §7.4），只读。根 skill 不存在 → 404 `SKILL_NOT_FOUND`。 */
export const previewSkillRevocationEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/skills/revocations/preview`,
  request: z.strictObject({ root: skillRevocationRootInputSchema }),
  response: z.object({ preview: skillRevocationPreviewSchema }),
  errors: ["SKILL_NOT_FOUND"],
  examples: [
    {
      name: "one skill",
      request: { root: { kind: "skill", skillId: SKILL_ID } },
      response: { preview: { root: { kind: "skill", skillId: SKILL_ID }, steps: [] } },
    },
  ],
});

/**
 * 级联撤销一个 DO 事务落地。预览后库变了 → 409 `REVOCATION_CHANGED`（错误体带新预览）；某步写入被拒 → 422 `REVOCATION_FAILED`（整批
 * 回滚）；根 skill 不存在 → 404。
 */
export const revokeSkillsEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/skills/revocations`,
  request: skillRevocationInputSchema,
  response: z.object({
    revocation: z.object({
      revocationId: z.string(),
      root: skillRevocationPreviewSchema.shape.root,
      steps: z.array(skillRevocationStepViewSchema),
    }),
  }),
  errors: ["SKILL_NOT_FOUND", "REVOCATION_CHANGED", "REVOCATION_FAILED"],
  examples: [
    {
      name: "revoke",
      request: { root: { kind: "skill", skillId: SKILL_ID }, expected: [] },
      response: {
        revocation: {
          revocationId: "rev-1",
          root: { kind: "skill", skillId: SKILL_ID },
          steps: [],
        },
      },
    },
  ],
});

/** 官方 skill 最新版（或 `version` 指定的平台版本）的只读内容（SIGLA-2494）。 */
export const officialSkillEndpoint = defineEndpoint({
  method: "GET",
  path: officialPath,
  request: z.strictObject({ key: officialKey, version: z.exactOptional(z.coerce.number()) }),
  response: z.object({ content: officialSkillContentViewSchema }),
  errors: ["OFFICIAL_SKILL_NOT_FOUND"],
  examples: [
    {
      name: "latest",
      request: { key: "market-brief" },
      response: {
        content: {
          key: "market-brief",
          version: 1,
          description: "Daily brief.",
          body: "Body",
          references: [],
        },
      },
    },
  ],
});

/** 从官方目录添加（启用、全部 bot，幂等）；所有者 skill 占了这个 name → 409 `NAME_IN_USE`；已下线 → 409 `OFFICIAL_SKILL_RETIRED`。 */
export const addOfficialSkillEndpoint = defineEndpoint({
  method: "POST",
  path: officialPath,
  request: z.strictObject({ key: officialKey }),
  response: z.object({ entry: officialSkillEntrySchema }),
  errors: OFFICIAL_ERRORS,
  examples: [
    { name: "add", request: { key: "market-brief" }, response: { entry: EXAMPLE_OFFICIAL_ENTRY } },
  ],
});

/** 从库里移除（可重新添加）；不在库里 → 404。 */
export const removeOfficialSkillEndpoint = defineEndpoint({
  method: "DELETE",
  path: officialPath,
  request: z.strictObject({ key: officialKey }),
  response: z.undefined(),
  status: 204,
  errors: ["OFFICIAL_SKILL_NOT_FOUND"],
  examples: [{ name: "remove", request: { key: "market-brief" }, response: undefined }],
});

/** 官方条目的库状态（启停 / 可见范围 / 调用方式）。 */
export const officialSkillStateEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${officialPath}/state`,
  request: officialSkillStateInputSchema.extend({ key: officialKey }),
  response: z.object({ entry: officialSkillEntrySchema }),
  errors: OFFICIAL_ERRORS,
  examples: [
    {
      name: "disable",
      request: { key: "market-brief", enabled: false },
      response: { entry: { ...EXAMPLE_OFFICIAL_ENTRY, enabled: false } },
    },
  ],
});

/** 复制为我的（`copy_official`，可信、默认 name `my-<key>`）；失败同编辑。 */
export const copyOfficialSkillEndpoint = defineEndpoint({
  method: "POST",
  path: `${officialPath}/copy`,
  request: officialSkillCopyInputSchema.extend({ key: officialKey }),
  response: saved,
  status: 201,
  errors: ["OFFICIAL_SKILL_NOT_FOUND", ...SAVE_ERRORS],
  examples: [
    {
      name: "copy",
      request: { key: "market-brief", title: "Market brief" },
      response: {
        skill: { ...EXAMPLE_SKILL_DETAIL, origin: "copy_official" },
        versionCreated: true,
      },
    },
  ],
});

/** 库状态变化的最近活动（新的在前）。 */
export const skillActivityEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/skills/activity`,
  request: z.strictObject({}),
  response: z.object({ activity: z.array(skillActivityViewSchema) }),
  errors: [],
  examples: [{ name: "none", request: {}, response: { activity: [] } }],
});

export const skillEndpoint = defineEndpoint({
  method: "GET",
  path: skillPath,
  request: z.strictObject({ skillId }),
  response: z.object({ skill: skillDetailSchema }),
  errors: ["SKILL_NOT_FOUND"],
  examples: [
    { name: "detail", request: { skillId: SKILL_ID }, response: { skill: EXAMPLE_SKILL_DETAIL } },
  ],
});

/** 编辑（带 `baseVersion` 乐观锁）。 */
export const updateSkillEndpoint = defineEndpoint({
  method: "PUT",
  path: skillPath,
  request: skillUpdateInputSchema.extend({ skillId }),
  response: saved,
  errors: SAVE_ERRORS,
  examples: [
    {
      name: "edit",
      request: { skillId: SKILL_ID, ...DRAFT, baseVersion: 1 },
      response: { skill: { ...EXAMPLE_SKILL_DETAIL, currentVersion: 2 }, versionCreated: true },
    },
  ],
});

/**
 * 硬删（SIGLA-2485，清线程副本）；不存在 → 404。`cascade=1`（SIGLA-2491）= 同一事务先连带撤销后代；某步被拒 → 422 `REVOCATION_FAILED`
 *（连删除一起回滚）。
 */
export const deleteSkillEndpoint = defineEndpoint({
  method: "DELETE",
  path: skillPath,
  request: z.strictObject({ skillId, cascade: z.exactOptional(z.string()) }),
  response: z.undefined(),
  status: 204,
  errors: ["SKILL_NOT_FOUND", "REVOCATION_FAILED"],
  examples: [
    { name: "delete", request: { skillId: SKILL_ID }, response: undefined },
    { name: "cascade", request: { skillId: SKILL_ID, cascade: "1" }, response: undefined },
  ],
});

/** History（SIGLA-2484）：全部版本元数据，新的在前。 */
export const skillVersionsEndpoint = defineEndpoint({
  method: "GET",
  path: `${skillPath}/versions`,
  request: z.strictObject({ skillId }),
  response: z.object({ versions: z.array(skillVersionSummarySchema) }),
  errors: ["SKILL_NOT_FOUND"],
  examples: [
    {
      name: "one version",
      request: { skillId: SKILL_ID },
      response: {
        versions: [
          {
            version: 1,
            parentVersion: null,
            origin: "owner_edit",
            actor: { kind: "owner" },
            createdAt: T,
            changeNote: "",
            trust: "trusted",
            restoredFrom: null,
            contentPruned: false,
          },
        ],
      },
    },
  ],
});

/** 旧版本复制成新版本（undo = 恢复到父版本，SIGLA-2484）；目标内容已清理 → 404 `SKILL_VERSION_UNAVAILABLE`。 */
export const restoreSkillEndpoint = defineEndpoint({
  method: "POST",
  path: `${skillPath}/restore`,
  request: skillRestoreInputSchema.extend({ skillId }),
  response: saved,
  errors: SAVE_ERRORS,
  examples: [
    {
      name: "restore",
      request: { skillId: SKILL_ID, version: 1, baseVersion: 2 },
      response: {
        skill: { ...EXAMPLE_SKILL_DETAIL, currentVersion: 3, origin: "restore" },
        versionCreated: true,
      },
    },
  ],
});

/** 一个版本的全部内容；skill 已删 / 版本被裁剪 → 404 `SKILL_NOT_FOUND`。 */
export const skillVersionEndpoint = defineEndpoint({
  method: "GET",
  path: `${skillPath}/versions/:version`,
  request: z.strictObject({ skillId, version: z.coerce.number() }),
  response: z.object({ version: skillVersionContentSchema }),
  errors: ["SKILL_NOT_FOUND"],
  examples: [
    {
      name: "v1",
      request: { skillId: SKILL_ID, version: 1 },
      response: {
        version: {
          name: "funding-check",
          title: "Funding check",
          version: 1,
          description: "Compare funding rates.",
          body: EXAMPLE_SKILL_DETAIL.body,
          references: [],
        },
      },
    },
  ],
});

/**
 * 库状态（启停 / 可见范围 / 调用方式 / 锁定 / 目录描述，SIGLA-2482 / 2486）。指定 bot 集合里有本所有者没有的 bot → 422 `INVALID_SCOPE`；
 * 目录描述不合规 / 不可信 skill 没有所有者亲写的目录描述却要启用 → 422。
 */
export const skillStateEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${skillPath}/state`,
  request: skillStateInputSchema.extend({ skillId }),
  response: z.object({ skill: skillDetailSchema }),
  errors: [
    "SKILL_NOT_FOUND",
    "INVALID_SCOPE",
    "INVALID_CATALOG_DESCRIPTION",
    "CATALOG_DESCRIPTION_REQUIRED",
  ],
  examples: [
    {
      name: "disable",
      request: { skillId: SKILL_ID, enabled: false },
      response: { skill: { ...EXAMPLE_SKILL_DETAIL, enabled: false } },
    },
  ],
});
