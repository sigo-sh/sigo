import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  addOfficialSkillEndpoint,
  copyOfficialSkillEndpoint,
  createSkillEndpoint,
  deleteSkillEndpoint,
  importSkillEndpoint,
  officialSkillEndpoint,
  officialSkillStateEndpoint,
  previewSkillRevocationEndpoint,
  removeOfficialSkillEndpoint,
  restoreSkillEndpoint,
  revokeSkillsEndpoint,
  skillActivityEndpoint,
  skillEndpoint,
  skillsEndpoint,
  skillSettingsEndpoint,
  skillStateEndpoint,
  skillVersionEndpoint,
  skillVersionsEndpoint,
  undoSkillWriteEndpoint,
  updateSkillEndpoint,
} from "@sigla/skills/contract";
import {
  OfficialSkillCopyRequestSchema,
  OfficialSkillStateRequestSchema,
  SkillCreateRequestSchema,
  SkillImportRequestSchema,
  SkillLibrarySettingsSchema,
  SkillRestoreRequestSchema,
  SkillRevocationRequestSchema,
  SkillRevocationRootSchema,
  SkillStateRequestSchema,
  SkillUpdateRequestSchema,
  type OfficialSkillEntry,
  type OfficialSkillWriteError,
  type SkillSaveResult,
} from "@sigla/skills/server";

import type { BotEnv } from "../app";
import { domainInput, HttpError } from "../http";
import { open, ownerStub } from "./session";

// Skill 库（SIGLA-2480，ADR-0307 §11）：所有者的编辑器入口。写入一律 `owner_edit`（可信）；导入 / 恢复 / bot 自写的撤销与开关见各路由。
// 失败体恒 `{ error }`（大写码），附带：
// - `INVALID_DRAFT`（422）+ `issues: [{ field, code }]`（字段规则与两壳同一份 `validateSkillDraft`）；
// - `NAME_TAKEN`（409）；`SKILL_CHANGED`（409）+ `currentVersion` + `skill`（服务端当前版本全部内容，壳出字段 diff；不自动合并）；
// - `SKILL_QUOTA_EXCEEDED`（422）+ `quota: { kind, limit, used, needed }`；`SKILL_NOT_FOUND`（404）；
// - `SKILL_VERSION_UNAVAILABLE`（404，恢复的目标版本内容已被裁剪，SIGLA-2484）；
// - `SKILL_SCAN_REJECTED`（422）+ `findings: [{ rule, tier, location, line }]`（扫描命中拒收档，SIGLA-2486，不带命中原文）；
// - `INVALID_IMPORT`（422）+ `issue`（导入整份硬拒；上传另有压缩包安全拒收，SIGLA-2487）；导入新建撞名的 `NAME_TAKEN` 另带 `suggestedName`。
// 导出（SIGLA-2487）成功体是文件本身（`content-disposition: attachment`），不是 JSON。

const SKILL_ID_PATTERN = /^[0-9A-Za-z-]{1,64}$/;
/** 官方 skill key（ADR-0307 §2 name 规则的子集，SIGLA-2494）。 */
const OFFICIAL_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `POST /skills/undo` 的请求体（SIGLA-2489）。 */
const SkillUndoRequestSchema = z.strictObject({ approvalId: z.string().min(1).max(64) });

export function skillIdOf(skillId: string): string {
  if (!SKILL_ID_PATTERN.test(skillId)) throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
  return skillId;
}

function officialKeyOf(key: string): string {
  if (key.length > 64 || !OFFICIAL_KEY_PATTERN.test(key))
    throw new HTTPException(404, { message: "OFFICIAL_SKILL_NOT_FOUND" });
  return key;
}

/** 官方条目写入的回执：成功 `{ entry }`，失败大写码（SIGLA-2494）。 */
function officialEntryOf(result: OfficialSkillEntry | OfficialSkillWriteError) {
  switch (result) {
    case "official_skill_not_found":
      throw new HTTPException(404, { message: "OFFICIAL_SKILL_NOT_FOUND" });
    case "invalid_scope":
      throw new HttpError(422, "INVALID_SCOPE");
    case "name_in_use":
      throw new HttpError(409, "NAME_IN_USE");
    case "official_skill_retired":
      throw new HttpError(409, "OFFICIAL_SKILL_RETIRED");
    default:
      return { entry: result };
  }
}

/** 写入的回执：成功 `{ skill, versionCreated }`；失败按码带附加字段（见文件头）。 */
function savedOf(result: SkillSaveResult) {
  if (result.ok) return { skill: result.skill, versionCreated: result.versionCreated };
  switch (result.error) {
    case "invalid_draft":
      throw new HttpError(422, "INVALID_DRAFT", { issues: result.issues });
    case "name_taken":
      throw new HttpError(
        409,
        "NAME_TAKEN",
        "suggestedName" in result ? { suggestedName: result.suggestedName } : {},
      );
    case "skill_scan_rejected":
      throw new HttpError(422, "SKILL_SCAN_REJECTED", { findings: result.findings });
    case "invalid_import":
      throw new HttpError(422, "INVALID_IMPORT", { issue: result.issue });
    case "skill_changed":
      throw new HttpError(409, "SKILL_CHANGED", {
        currentVersion: result.currentVersion,
        skill: result.current,
      });
    case "skill_quota_exceeded":
      throw new HttpError(422, "SKILL_QUOTA_EXCEEDED", { quota: result.quota });
    case "skill_version_unavailable":
      throw new HttpError(404, "SKILL_VERSION_UNAVAILABLE");
    case "skill_not_found":
      throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
  }
}

export const skillRoutes = new Hono<BotEnv>();

// 注册次序：静态路径（import / settings / undo / revocations / official / activity）先于 `/skills/:skillId`；导出（字节下载）在
// `uncontracted/skillExports.ts`，由 app 先于本组挂载。

/** `{ skills, official, officialCatalog, usage, botWritesEnabled }`。 */
mountEndpoint(
  skillRoutes,
  skillsEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return stub.skills().listSkills(owner);
  },
  open,
);

/** `{ name, title, description, body }` → 201 `{ skill, versionCreated }`。 */
mountEndpoint(
  skillRoutes,
  createSkillEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    return savedOf(
      await stub.skills().createSkill(owner, domainInput(SkillCreateRequestSchema, input)),
    );
  },
  open,
);

/** `{ text | file, name?, overwrite? }` → 201 `{ skill, versionCreated }`（SIGLA-2486 / 2487）：落库停用、不可信。 */
mountEndpoint(
  skillRoutes,
  importSkillEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    // 契约把「粘贴 / 上传」扁平成一个对象；没给的键不带过去，交 domain 的联合判二选一
    const request = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== undefined),
    );
    return savedOf(
      await stub.skills().importSkill(owner, domainInput(SkillImportRequestSchema, request)),
    );
  },
  open,
);

/** `{ botWritesEnabled }` → 库视图（SIGLA-2489，ADR-0307 §8）。 */
mountEndpoint(
  skillRoutes,
  skillSettingsEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    return stub.skills().setSkillSettings(owner, domainInput(SkillLibrarySettingsSchema, input));
  },
  open,
);

/** `{ approvalId }` → `{ result }`（SIGLA-2489，ADR-0307 §7.3 / §8）：撤销 bot 的一次自写，回带 `undoneAt` 的结果。 */
mountEndpoint(
  skillRoutes,
  undoSkillWriteEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const { approvalId } = domainInput(SkillUndoRequestSchema, input);
    const outcome = await stub.skills().undoSkillWrite(owner, approvalId);
    if (outcome.ok) return { result: outcome.result };
    if (outcome.error === "approval_not_found")
      throw new HTTPException(404, { message: "APPROVAL_NOT_FOUND" });
    throw new HttpError(
      409,
      outcome.error === "already_undone" ? "ALREADY_UNDONE" : "SKILL_CHANGED",
    );
  },
  open,
);

/** `{ root }` → `{ preview: { root, steps } }`（SIGLA-2491，ADR-0307 §7.4）：级联撤销预览，只读。 */
mountEndpoint(
  skillRoutes,
  previewSkillRevocationEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const { root } = domainInput(z.strictObject({ root: SkillRevocationRootSchema }), input);
    const preview = await stub.skills().previewSkillRevocation(owner, root);
    if (preview === null) throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
    return { preview };
  },
  open,
);

/**
 * `{ root, expected }` → `{ revocation: { revocationId, root, steps } }`：级联撤销一个 DO 事务落地。预览后库变了 → 409 `REVOCATION_CHANGED`
 * + `preview`（新求解）；某步写入被拒 → 422 `REVOCATION_FAILED`（整批回滚）；根 skill 不存在 → 404。
 */
mountEndpoint(
  skillRoutes,
  revokeSkillsEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const request = domainInput(SkillRevocationRequestSchema, input);
    const outcome = await stub.skills().revokeSkills(owner, request);
    if (outcome === null) throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
    if (outcome.ok)
      return {
        revocation: {
          revocationId: outcome.revocationId,
          root: request.root,
          steps: outcome.steps,
        },
      };
    if (outcome.error === "revocation_changed")
      throw new HttpError(409, "REVOCATION_CHANGED", {
        preview: { root: request.root, steps: outcome.steps },
      });
    throw new HttpError(422, "REVOCATION_FAILED");
  },
  open,
);

/** `{ content }`：官方最新版（或 `?version=N` 指定平台版本）的只读内容（SIGLA-2494）。 */
mountEndpoint(
  skillRoutes,
  officialSkillEndpoint,
  async ({ key, version }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = officialKeyOf(key);
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 1))
      throw new HTTPException(404, { message: "OFFICIAL_SKILL_NOT_FOUND" });
    const content = await stub.skills().getOfficialSkill(owner, id, version);
    if (content === null) throw new HTTPException(404, { message: "OFFICIAL_SKILL_NOT_FOUND" });
    return { content };
  },
  open,
);

/** `{ entry }`：从官方目录添加（启用、全部 bot，幂等）。 */
mountEndpoint(
  skillRoutes,
  addOfficialSkillEndpoint,
  async ({ key }, c) => {
    const { owner, stub } = ownerStub(c);
    return officialEntryOf(await stub.skills().addOfficialSkill(owner, officialKeyOf(key)));
  },
  open,
);

/** 204：从库里移除（可重新添加）；不在库里 → 404。 */
mountEndpoint(
  skillRoutes,
  removeOfficialSkillEndpoint,
  async ({ key }, c) => {
    const { owner, stub } = ownerStub(c);
    if (!(await stub.skills().removeOfficialSkill(owner, officialKeyOf(key))))
      throw new HTTPException(404, { message: "OFFICIAL_SKILL_NOT_FOUND" });
    return undefined;
  },
  open,
);

/** `{ enabled?, scope?, invocation? }` → `{ entry }`：官方条目的库状态。 */
mountEndpoint(
  skillRoutes,
  officialSkillStateEndpoint,
  async ({ key, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = officialKeyOf(key);
    const patch = domainInput(OfficialSkillStateRequestSchema, input);
    return officialEntryOf(await stub.skills().setOfficialSkillState(owner, id, patch));
  },
  open,
);

/** `{ title }` → 201 `{ skill, versionCreated }`：复制为我的（`copy_official`，可信、默认 name `my-<key>`）；失败同编辑。 */
mountEndpoint(
  skillRoutes,
  copyOfficialSkillEndpoint,
  async ({ key, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = officialKeyOf(key);
    const result = await stub
      .skills()
      .copyOfficialSkill(owner, id, domainInput(OfficialSkillCopyRequestSchema, input));
    if (!result.ok && result.error === "official_skill_not_found")
      throw new HTTPException(404, { message: "OFFICIAL_SKILL_NOT_FOUND" });
    return savedOf(result);
  },
  open,
);

/** `{ activity }`：库状态变化的最近活动（新的在前）。 */
mountEndpoint(
  skillRoutes,
  skillActivityEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return { activity: await stub.skills().skillActivity(owner) };
  },
  open,
);

mountEndpoint(
  skillRoutes,
  skillEndpoint,
  async ({ skillId }, c) => {
    const { owner, stub } = ownerStub(c);
    const skill = await stub.skills().getSkill(owner, skillIdOf(skillId));
    if (skill === null) throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
    return { skill };
  },
  open,
);

/** `{ …, baseVersion }` → `{ skill, versionCreated }`。 */
mountEndpoint(
  skillRoutes,
  updateSkillEndpoint,
  async ({ skillId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = skillIdOf(skillId);
    return savedOf(
      await stub.skills().updateSkill(owner, id, domainInput(SkillUpdateRequestSchema, input)),
    );
  },
  open,
);

/**
 * 204（SIGLA-2485，硬删并清线程副本；不存在 → 404 `SKILL_NOT_FOUND`）。`?cascade=1`（SIGLA-2491，§7.4）= 同一事务先连带撤销后代；
 * 某步被拒 → 422 `REVOCATION_FAILED`（连删除一起回滚）。
 */
mountEndpoint(
  skillRoutes,
  deleteSkillEndpoint,
  async ({ skillId, cascade }, c) => {
    const { owner, stub } = ownerStub(c);
    const deleted = await stub
      .skills()
      .deleteSkill(owner, skillIdOf(skillId), { cascade: cascade === "1" });
    if (deleted === "revocation_failed") throw new HttpError(422, "REVOCATION_FAILED");
    if (!deleted) throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
    return undefined;
  },
  open,
);

/** `{ versions }`（SIGLA-2484）：History tab，全部版本元数据，新的在前。 */
mountEndpoint(
  skillRoutes,
  skillVersionsEndpoint,
  async ({ skillId }, c) => {
    const { owner, stub } = ownerStub(c);
    const versions = await stub.skills().listSkillVersions(owner, skillIdOf(skillId));
    if (versions === null) throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
    return { versions };
  },
  open,
);

/**
 * `{ version, baseVersion }` → `{ skill, versionCreated }`（SIGLA-2484，ADR-0307 §7.3）：旧版本复制成新版本；undo = 恢复到父版本。失败同
 * 编辑，目标内容已清理 → `SKILL_VERSION_UNAVAILABLE`。
 */
mountEndpoint(
  skillRoutes,
  restoreSkillEndpoint,
  async ({ skillId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = skillIdOf(skillId);
    return savedOf(
      await stub.skills().restoreSkill(owner, id, domainInput(SkillRestoreRequestSchema, input)),
    );
  },
  open,
);

/** `{ version }`：一个版本的全部内容；skill 已删 / 版本被裁剪 → 404 `SKILL_NOT_FOUND`。 */
mountEndpoint(
  skillRoutes,
  skillVersionEndpoint,
  async ({ skillId, version }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = skillIdOf(skillId);
    if (!Number.isSafeInteger(version) || version < 1)
      throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
    const found = await stub.skills().getSkillVersion(owner, id, version);
    if (found === null) throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
    return { version: found };
  },
  open,
);

/** `{ enabled?, scope?, invocation?, catalogDescription? }` → `{ skill }`（SIGLA-2482；目录描述 SIGLA-2486）。 */
mountEndpoint(
  skillRoutes,
  skillStateEndpoint,
  async ({ skillId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = skillIdOf(skillId);
    const result = await stub
      .skills()
      .setSkillState(owner, id, domainInput(SkillStateRequestSchema, input));
    if (result === "skill_not_found") throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
    if (result === "invalid_scope") throw new HttpError(422, "INVALID_SCOPE");
    // SIGLA-2486（§5.3）：目录描述不合规 / 不可信 skill 没有所有者亲写的目录描述却要启用
    if (result === "invalid_catalog_description")
      throw new HttpError(422, "INVALID_CATALOG_DESCRIPTION");
    if (result === "catalog_description_required")
      throw new HttpError(422, "CATALOG_DESCRIPTION_REQUIRED");
    return { skill: result };
  },
  open,
);
