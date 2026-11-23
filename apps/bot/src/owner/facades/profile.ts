import { RpcTarget } from "cloudflare:workers";

import {
  PROFILE_TOOL_NAMES,
  type ProfileSnapshot,
  type ProfileUndoResult,
  type ProfileWriteResult,
} from "@sigla/bot/server";

import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";

/** 所有者画像（核心 Profile，SIGLA-2022）。 */
export class ProfileFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** `GET /profile`：在效条目按 `updated_at` 先后 + 已用 %。 */
  listProfile(identity: OwnerIdentity): ProfileSnapshot {
    this.#k.ensureOwner(identity);
    return this.#k.profile.snapshot();
  }

  /**
   * `POST /profile/undo`（SIGLA-2022）：撤销 bot 的一次画像写入（按那张审批找）。成功后执行结果补上 `undoneAt`、回执挂到此刻线程末条
   * 消息之后：模型下一轮在历史里读到撤销，不再重存；客户端经回执推送看到记忆行变成「已撤销」。
   */
  async undoProfileEntry(identity: OwnerIdentity, approvalId: string): Promise<ProfileUndoResult> {
    const k = this.#k;
    k.ensureOwner(identity);
    let outcome: ProfileUndoResult = { ok: false, error: "approval_not_found" };
    // 撤销与审批改写同步落（`amendExecuted` 等完锚点才调这里）
    await k.approvals.amendExecuted(approvalId, (approval) => {
      if (!(PROFILE_TOOL_NAMES as readonly string[]).includes(approval.action)) return null;
      outcome = k.profile.undo(approval, new Date().toISOString());
      return outcome.ok ? outcome.result : null;
    });
    return outcome;
  }

  /** `POST /profile`：用户手动加一条（`source='user'`）。 */
  addProfileEntry(identity: OwnerIdentity, body: string): ProfileWriteResult {
    this.#k.ensureOwner(identity);
    return this.#k.profile.add(body);
  }

  /** `PATCH /profile/:entryId`：改写后归用户。 */
  updateProfileEntry(identity: OwnerIdentity, entryId: string, body: string): ProfileWriteResult {
    this.#k.ensureOwner(identity);
    return this.#k.profile.update(entryId, body);
  }

  /** `DELETE /profile/:entryId`：false = 不存在。 */
  deleteProfileEntry(identity: OwnerIdentity, entryId: string): boolean {
    this.#k.ensureOwner(identity);
    return this.#k.profile.remove(entryId);
  }
}
