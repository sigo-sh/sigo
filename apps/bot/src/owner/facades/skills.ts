import { RpcTarget } from "cloudflare:workers";

import type {
  OfficialSkillContentView,
  OfficialSkillCopyRequest,
  OfficialSkillEntry,
  OfficialSkillStateRequest,
  OfficialSkillWriteError,
  SkillActivityView,
  SkillCreateRequest,
  SkillDetail,
  SkillExportFile,
  SkillImportRequest,
  SkillLibrarySettings,
  SkillLibrarySnapshot,
  SkillPinnedVersion,
  SkillRestoreRequest,
  SkillRevocationOutcome,
  SkillRevocationPreview,
  SkillRevocationRequest,
  SkillRevocationRoot,
  SkillSaveResult,
  SkillStateError,
  SkillStateRequest,
  SkillUndoResult,
  SkillUpdateRequest,
  SkillVersionSummary,
} from "@sigla/skills/server";

import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";

/** Skill 库（skills，SIG-142，ADR-0307）：库用例在 `SkillService`，写后的跨 context 收尾在 `SkillLibrary`。 */
export class SkillsFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** `GET /skills`（SIGLA-2480）：所有者 skill 库，按 name 字典序。 */
  listSkills(identity: OwnerIdentity): SkillLibrarySnapshot {
    this.#k.ensureOwner(identity);
    return this.#k.skills.snapshot();
  }

  /** `POST /skills/official/:key`（SIGLA-2494）：从官方目录添加（启用、全部 bot；已在库里幂等）。 */
  addOfficialSkill(
    identity: OwnerIdentity,
    key: string,
  ): OfficialSkillEntry | OfficialSkillWriteError {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.addOfficial(key);
  }

  /** `PATCH /skills/official/:key/state`：官方条目的启停 / 可见范围 / 调用方式。 */
  setOfficialSkillState(
    identity: OwnerIdentity,
    key: string,
    patch: OfficialSkillStateRequest,
  ): OfficialSkillEntry | OfficialSkillWriteError {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.setOfficialState(key, patch);
  }

  /** `DELETE /skills/official/:key`：从库里移除官方条目（可重新添加）。不在库里 → false。 */
  removeOfficialSkill(identity: OwnerIdentity, key: string): boolean {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.removeOfficial(key);
  }

  /** `GET /skills/official/:key`：官方 skill 最新版（或 `version`）的只读内容；没有 → null。 */
  getOfficialSkill(
    identity: OwnerIdentity,
    key: string,
    version?: number,
  ): OfficialSkillContentView | null {
    this.#k.ensureOwner(identity);
    return this.#k.skills.officialContent(key, version);
  }

  /** `POST /skills/official/:key/copy { title }`：复制为我的（`copy_official`，可信、启用、全部 bot）。 */
  copyOfficialSkill(
    identity: OwnerIdentity,
    key: string,
    request: OfficialSkillCopyRequest,
  ): Promise<SkillSaveResult | { readonly ok: false; readonly error: "official_skill_not_found" }> {
    this.#k.ensureOwner(identity);
    return this.#k.skills.copyOfficial(key, request);
  }

  /** `GET /skills/:skillId`：当前版本全部内容；不存在 → null。 */
  getSkill(identity: OwnerIdentity, skillId: string): SkillDetail | null {
    this.#k.ensureOwner(identity);
    return this.#k.skills.get(skillId);
  }

  /** `GET /skills/:skillId/versions/:version`：一个版本的全部内容；skill 已删 / 版本被裁剪 → null。 */
  getSkillVersion(
    identity: OwnerIdentity,
    skillId: string,
    version: number,
  ): SkillPinnedVersion | null {
    this.#k.ensureOwner(identity);
    return this.#k.skills.pinnedVersion(skillId, version);
  }

  /** `POST /skills`：所有者在编辑器里新建（`owner_edit`，可信、启用）。 */
  createSkill(identity: OwnerIdentity, request: SkillCreateRequest): Promise<SkillSaveResult> {
    this.#k.ensureOwner(identity);
    return this.#k.skills.create(request);
  }

  /** `POST /skills/import`（SIGLA-2486 / 2487）：粘贴 SKILL.md 或上传 `.md` / `.zip` / `.skill` 导入；落库不可信、新建停用。 */
  importSkill(identity: OwnerIdentity, request: SkillImportRequest): Promise<SkillSaveResult> {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.importSkill(request);
  }

  /** `GET /skills/:skillId/export`（SIGLA-2487）：单个导出当前版本（有参考资料出 zip，否则 SKILL.md）；不存在 → null。 */
  exportSkill(identity: OwnerIdentity, skillId: string): SkillExportFile | null {
    this.#k.ensureOwner(identity);
    return this.#k.skills.exportOne(skillId, new Date());
  }

  /** `GET /skills/export`（SIGLA-2487）：全部导出所有者 skill 的当前版本，一个 zip、每 skill 一个文件夹。 */
  exportSkills(identity: OwnerIdentity): SkillExportFile {
    this.#k.ensureOwner(identity);
    return this.#k.skills.exportAll(new Date());
  }

  /** `PUT /skills/:skillId`：编辑出新版本（`baseVersion` 不等于当前版本即拒，内容没变不出版本）。 */
  updateSkill(
    identity: OwnerIdentity,
    skillId: string,
    request: SkillUpdateRequest,
  ): Promise<SkillSaveResult> {
    this.#k.ensureOwner(identity);
    return this.#k.skills.update(skillId, request);
  }

  /** `GET /skills/:skillId/versions`（SIGLA-2484）：History tab，全部版本元数据（新的在前）；skill 不存在 → null。 */
  listSkillVersions(identity: OwnerIdentity, skillId: string): SkillVersionSummary[] | null {
    this.#k.ensureOwner(identity);
    return this.#k.skills.versions(skillId);
  }

  /** `POST /skills/:skillId/restore`（SIGLA-2484）：把仍有内容的旧版本复制成新版本；`baseVersion` 同编辑。 */
  restoreSkill(
    identity: OwnerIdentity,
    skillId: string,
    request: SkillRestoreRequest,
  ): SkillSaveResult {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.restore(skillId, request);
  }

  /** `PATCH /skills/:skillId/state`（SIGLA-2482）：库状态——启停 / 可见范围 / 调用方式 / 目录描述（不出版本）。 */
  setSkillState(
    identity: OwnerIdentity,
    skillId: string,
    patch: SkillStateRequest,
  ): Promise<SkillDetail | SkillStateError> {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.setState(skillId, patch);
  }

  /** `DELETE /skills/:skillId`（SIGLA-2485）：硬删并清线程副本。不存在 → false。 */
  deleteSkill(
    identity: OwnerIdentity,
    skillId: string,
    options: { readonly cascade?: boolean } = {},
  ): Promise<boolean | "revocation_failed"> {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.delete(skillId, options);
  }

  /** `POST /skills/revocations/preview`（SIGLA-2491）：级联撤销预览。只读。根 skill 不存在 → null。 */
  previewSkillRevocation(
    identity: OwnerIdentity,
    root: SkillRevocationRoot,
  ): SkillRevocationPreview | null {
    this.#k.ensureOwner(identity);
    return this.#k.skills.previewRevocation(root);
  }

  /** `POST /skills/revocations`（SIGLA-2491）：级联撤销落地；与预览不同即拒。根 skill 不存在 → null。 */
  revokeSkills(
    identity: OwnerIdentity,
    request: SkillRevocationRequest,
  ): SkillRevocationOutcome | null {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.revoke(request);
  }

  /** `PUT /skills/settings`（SIGLA-2489）：库级设置「允许 bot 写 skill」。回整个库视图。 */
  setSkillSettings(identity: OwnerIdentity, settings: SkillLibrarySettings): SkillLibrarySnapshot {
    this.#k.ensureOwner(identity);
    return this.#k.skills.setBotWritesEnabled(settings.botWritesEnabled);
  }

  /** `POST /skills/undo`（SIGLA-2489）：撤销 bot 的一次自写（按那张审批找，回执上的 Undo）。 */
  undoSkillWrite(identity: OwnerIdentity, approvalId: string): Promise<SkillUndoResult> {
    this.#k.ensureOwner(identity);
    return this.#k.skillLibrary.undoBotWrite(approvalId);
  }

  /** `GET /skills/activity`：库状态变化的最近活动（ADR-0307 §7.5），新的在前。 */
  skillActivity(identity: OwnerIdentity): SkillActivityView[] {
    this.#k.ensureOwner(identity);
    return this.#k.skills.activity();
  }
}
