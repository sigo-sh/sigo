import { RpcTarget } from "cloudflare:workers";

import { toRunView, type RunView } from "@sigla/bot/server";

import type { AnswerApprovalResult, ApprovalAnswerExtras } from "../approvalAnswers";
import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";

/** Run 与审批（核心）：运行详情、确认卡答复。 */
export class RunsFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** `GET /bots/:botId/runs`：线程「运行详情」的数据，新到旧。null = 不是本所有者的 bot。 */
  listRuns(identity: OwnerIdentity, botId: string, limit: number): RunView[] | null {
    const { db } = this.#k;
    this.#k.ensureOwner(identity);
    if (db.bots.get(botId) === null) return null;
    const toolCalls = db.runs.listToolCallsForBotRuns(botId, limit);
    return db.runs.listByBot(botId, limit).map((run) => toRunView(run, toolCalls.get(run.runId)));
  }

  /**
   * `GET /bots/:botId/runs/:runId`：展开某条消息的运行详情时懒加载（SIGLA-1897）。`bot_not_found` = 不是本所有者的 bot；`run_not_found` =
   * 该 bot 下没有这个 Run。
   */
  getRun(
    identity: OwnerIdentity,
    botId: string,
    runId: string,
  ): RunView | "bot_not_found" | "run_not_found" {
    const { db } = this.#k;
    this.#k.ensureOwner(identity);
    if (db.bots.get(botId) === null) return "bot_not_found";
    const run = db.runs.get(runId);
    if (run === null || run.botId !== botId) return "run_not_found";
    return toRunView(run, db.runs.listToolCalls(runId));
  }

  /** `POST /bots/:botId/approvals/:approvalId`：用户在确认卡上批准 / 拒绝（SIGLA-1831），见 `ApprovalAnswers.answer`。 */
  answerApproval(
    identity: OwnerIdentity,
    botId: string,
    approvalId: string,
    approved: boolean,
    extras: ApprovalAnswerExtras = {},
  ): Promise<AnswerApprovalResult> {
    this.#k.ensureOwner(identity);
    return this.#k.approvalAnswers.answer(identity, botId, approvalId, approved, extras);
  }
}
