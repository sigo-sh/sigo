import {
  SAVE_SKILL_TOOL,
  type OfficialSkillEntry,
  type OfficialSkillStateRequest,
  type OfficialSkillWriteError,
  type SkillDetail,
  type SkillImportRequest,
  type SkillRestoreRequest,
  type SkillRevocationOutcome,
  type SkillRevocationPreview,
  type SkillRevocationRequest,
  type SkillRevocationRoot,
  type SkillSaveResult,
  type SkillStateError,
  type SkillStateRequest,
  type SkillUndoResult,
} from "@sigla/skills/server";

import type { OwnerKernel } from "./kernel/OwnerKernel";

/**
 * skill 库写之后的跨 context 收尾（ADR-0307）：硬删后清线程副本（§3.3）、级联撤销（§7.4）、撤销 bot 自写与审批改写同步落（§8）。库本身的
 * 用例在 `SkillService`。Routine 不再结构化引用 skill（ADR-0370），故无「引用不可解析」的通知。
 */
export class SkillLibrary {
  private readonly k: OwnerKernel;

  constructor(k: OwnerKernel) {
    this.k = k;
  }

  addOfficial(key: string): OfficialSkillEntry | OfficialSkillWriteError {
    return this.k.skills.addOfficial(key);
  }

  /** 官方条目的启停 / 可见范围 / 调用方式（§10）。 */
  setOfficialState(
    key: string,
    patch: OfficialSkillStateRequest,
  ): OfficialSkillEntry | OfficialSkillWriteError {
    return this.k.skills.setOfficialState(key, patch);
  }

  removeOfficial(key: string): boolean {
    return this.k.skills.removeOfficial(key);
  }

  importSkill(request: SkillImportRequest): Promise<SkillSaveResult> {
    return this.k.skills.importSkill(request);
  }

  restore(skillId: string, request: SkillRestoreRequest): SkillSaveResult {
    return this.k.skills.restore(skillId, request);
  }

  setState(skillId: string, patch: SkillStateRequest): Promise<SkillDetail | SkillStateError> {
    return this.k.skills.setState(skillId, patch);
  }

  /** 硬删（ADR-0307 §3.3）：库表与审计一个事务落地，随即清各线程里的副本；中途被驱逐的由日常节拍接着做。不存在 → false。 */
  async delete(
    skillId: string,
    options: { readonly cascade?: boolean },
  ): Promise<boolean | "revocation_failed"> {
    const deleted = this.k.skills.hardDelete(skillId, options);
    if (deleted === null) return false;
    if (deleted === "revocation_failed") return deleted;
    await this.clearRemovedCopies();
    return true;
  }

  /** 级联撤销落地（一个 DO 事务）；与预览不同即拒。根 skill 不存在 → null。 */
  revoke(request: SkillRevocationRequest): SkillRevocationOutcome | null {
    return this.k.skills.revoke(request);
  }

  /**
   * 撤销 bot 的一次自写（按那张审批找）：写的那一版仍是当前版本才行（新建 = 硬删并清线程副本、修改 = 恢复到父版本）。成功后执行结果补上
   * `undoneAt`、回执挂到此刻线程末条消息之后。
   */
  async undoBotWrite(approvalId: string): Promise<SkillUndoResult> {
    let outcome: SkillUndoResult = { ok: false, error: "approval_not_found" };
    await this.k.approvals.amendExecuted(approvalId, (approval) => {
      if (approval.action !== SAVE_SKILL_TOOL) return null;
      outcome = this.k.skills.undoBotWrite(approval, new Date().toISOString());
      return outcome.ok ? outcome.result : null;
    });
    // 闭包里赋值：TS 的控制流收窄看不到，按声明类型读回
    const settled = outcome as SkillUndoResult;
    if (settled.ok && settled.deleted) await this.clearRemovedCopies();
    return settled;
  }

  /** 硬删 skill 后把线程副本换成 `[skill removed]`（失败只留痕，日常节拍接着做）。 */
  async clearRemovedCopies(): Promise<void> {
    await this.k.skillCopies.clearRemoved().catch(() => {
      console.error(
        JSON.stringify({ event: "skill_copies_clear_failed", user_id: this.k.ownerId() }),
      );
    });
  }
}
