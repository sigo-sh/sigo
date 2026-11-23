/**
 * Telegram 里的审批卡（SIGLA-2471，ADR-0306 §7；从 `ownerChannel.ts` 拆出，SIGLA-2466 review T4）。只为 Telegram 发起的那一轮出卡（收尾时随
 * 回复发在同一 topic）。按能力分档：一次性对外写 → 批准 / 拒绝按钮（`callback_data` 只放审批引用）；持久变更 → 摘要 +「在 App 中处理」深链；
 * 资金写 → 「已发送到你的手机」并推到手机。
 *
 * 按钮结算依次核：`from.id` = 本所有者的 Channel 身份（在用、连接活着）、`update_id` 未见过、这张审批是本所有者发到 Telegram 的卡、分档是
 * inline、仍待定、按钮未失效；一次性（与 App 谁先结算算谁）。按钮在出卡后 5 分钟失效（与审批 deadline 取较早者，review S2）：出卡时排一个
 * 一次性 schedule，到点主动把卡改成「回 App 处理」、撤按钮，不靠下一次点击。不论在哪一端结算（含过期、执行结果），卡都改成结论、撤按钮。
 */
import {
  telegramApprovalCard,
  telegramApprovalClosesAt,
  telegramApprovalConclusion,
  telegramApprovalOpen,
  telegramApprovalTier,
  type AnswerApprovalResult,
  type Approval,
  type Run,
  type TelegramAddress,
} from "@sigla/bot/server";

import { approvalSurfacesOf } from "./approvalKindSpecs";
import type { ChannelOutbox, LinkedTelegram } from "./channelOutbox";
import type { OwnerStores } from "./ownerStores";

export interface ChannelApprovalsDeps {
  readonly db: () => OwnerStores;
  readonly ownerId: () => string;
  /** 这个 chat 上有没有活着的 `telegram` 连接。 */
  readonly linkedChat: (chatId: string) => boolean;
  /** 线程里某条消息的 universal link（卡的「在 Sigla 中查看」）。 */
  readonly threadLink: (botId: string, messageId: string) => string;
  /** Telegram 按钮答卡（结算端 `telegram`）：与 App 答卡同一个用例服务，先结算者胜。 */
  readonly answerApproval: (
    botId: string,
    approvalId: string,
    approved: boolean,
  ) => Promise<AnswerApprovalResult>;
  /** 资金写推到手机（ADR-0306 §7 / ADR-0197）。失败只留痕。 */
  readonly pushToPhone: (approval: Approval) => Promise<void>;
  /** 排一个一次性 schedule：`atMs` 到点调 {@link ChannelApprovals.cardExpired}（跨驱逐照样到点）。 */
  readonly armCardExpiry: (approvalId: string, atMs: number) => Promise<void>;
  readonly now: () => Date;
}

/**
 * Telegram 审批按钮的结论（webhook 据此应答回调）：`approved` / `failed`（批准了但执行失败）/ `declined` 结算了；其余都没执行——
 * `not_pending` 已结算过（重复点、App 先结算、过期收掉）/ `expired` 按钮已失效 / `back_to_app` `to_phone` 不是 inline 类 / `not_found`
 * 不是本所有者发到 Telegram 的卡 / 身份类同入站。
 */
export type ChannelApprovalOutcome =
  | "approved"
  | "failed"
  | "declined"
  | "not_pending"
  | "expired"
  | "back_to_app"
  | "to_phone"
  | "not_found"
  | "rejected_identity"
  | "suspended"
  | "unbound"
  | "duplicate";

export class ChannelApprovals {
  private readonly deps: ChannelApprovalsDeps;
  private readonly outbox: ChannelOutbox;

  constructor(deps: ChannelApprovalsDeps, outbox: ChannelOutbox) {
    this.deps = deps;
    this.outbox = outbox;
  }

  /**
   * 这一轮建的、仍待定的审批各出一张卡（ADR-0306 §7「只在本轮出卡」），发在回复之后、同一 topic；记下消息 id 供结算后改写，inline 卡排上
   * 按钮失效的 schedule。资金写同时推到手机。回有没有至少一张卡送达。
   */
  async sendCards(run: Run, chatId: string, thread: number | null): Promise<boolean> {
    const db = this.deps.db();
    const pending = db.approvals
      .listAllBySourceRun(run.runId)
      .filter((approval) => approval.status === "pending" && approval.botId === run.botId);
    let delivered = false;
    for (const approval of pending) {
      const tier = telegramApprovalTier(approval, approvalSurfacesOf);
      const card = telegramApprovalCard(approval, { tier, appLink: this.approvalLink(approval) });
      const sent = await this.outbox.send(chatId, thread, card.text, {
        botId: run.botId,
        buttons: card.buttons,
        failureEvent: "channel_approval_card_failed",
      });
      if (sent.outcome === "blocked") return delivered;
      if (sent.messageId !== null) {
        delivered = true;
        db.channels.recordApprovalCard({
          approvalId: approval.id,
          botId: run.botId,
          messageId: sent.messageId,
          messageThreadId: sent.thread,
          tier,
        });
        if (tier === "inline") await this.armExpiry(approval);
        thread = sent.thread;
      }
      if (tier === "to_phone") {
        await this.deps.pushToPhone(approval).catch(() => {
          console.warn(
            JSON.stringify({ event: "channel_approval_push_failed", user_id: this.deps.ownerId() }),
          );
        });
      }
    }
    return delivered;
  }

  /** 按钮失效时刻 = 出卡时刻 + 5 分钟与审批 deadline 取较早者；排不上只留痕（点击时照样按时刻判失效）。 */
  private async armExpiry(approval: Approval): Promise<void> {
    const card = this.deps.db().channels.approvalCardOf(approval.id);
    if (card === null) return;
    const closesAt = telegramApprovalClosesAt(approval, Date.parse(card.sentAt));
    await this.deps.armCardExpiry(approval.id, closesAt).catch(() => {
      console.warn(
        JSON.stringify({
          event: "channel_approval_expiry_arm_failed",
          user_id: this.deps.ownerId(),
        }),
      );
    });
  }

  /**
   * 按钮到点失效（schedule 回调）：卡还待定 → 改成「回 App 处理」、撤按钮。已结算的（结算时已改过）/ 不是 inline 卡 / 还没到点 → 不动。
   */
  async cardExpired(approvalId: string): Promise<void> {
    const db = this.deps.db();
    const card = db.channels.approvalCardOf(approvalId);
    const approval = card === null ? null : db.approvals.get(approvalId);
    if (card === null || approval === null || card.tier !== "inline") return;
    if (telegramApprovalOpen(approval, Date.parse(card.sentAt), this.deps.now().getTime())) return;
    if (approval.status !== "pending") return;
    const linked = this.outbox.linked();
    if (linked !== null) await this.editCard(linked, card.messageId, approval);
  }

  /** 审批卡的「在 Sigla 中查看」：定位到提出它的那一轮（回复消息，没有则用户消息）。 */
  private approvalLink(approval: Approval): string {
    const run =
      approval.sourceRunId === null ? null : this.deps.db().runs.get(approval.sourceRunId);
    const messageId = run?.lastMessageId ?? run?.firstMessageId ?? "";
    return this.deps.threadLink(approval.botId ?? "", messageId);
  }

  /**
   * 一张审批结算了（任一端：Telegram 按钮、App、过期、执行完）：它在 Telegram 有卡 → 改成结论、撤按钮（ADR-0306 §7「App 先结算则回写」，
   * 手机类「随状态更新」）。未绑定 / 停用 / 连接已断就不动。
   */
  async resolved(approval: Approval): Promise<void> {
    const card = this.deps.db().channels.approvalCardOf(approval.id);
    if (card === null) return;
    const linked = this.outbox.linked();
    if (linked === null) return;
    await this.editCard(linked, card.messageId, approval);
  }

  private editCard(linked: LinkedTelegram, messageId: number, approval: Approval): Promise<void> {
    return this.outbox.edit(
      linked,
      messageId,
      telegramApprovalConclusion(approval, { appLink: this.approvalLink(approval) }),
    );
  }

  /**
   * 所有者点了审批卡上的批准 / 拒绝（ADR-0306 §7）。依次核身份 → 去重 → 卡归属 → 分档 → 待定 → 按钮未失效，通过才以结算端 `telegram` 答卡
   * （先结算者胜）；卡的改写由结算回调 {@link resolved} 统一做。按钮已失效的卡顺手改成「回 App 处理」。
   */
  async settle(
    input: TelegramAddress & { readonly approvalId: string; readonly approved: boolean },
  ): Promise<ChannelApprovalOutcome> {
    const db = this.deps.db();
    if (db.channels.identity("telegram") !== input.fromId || input.chatId !== input.fromId) {
      return "rejected_identity";
    }
    if (db.channels.suspended("telegram")) return "suspended";
    if (!this.deps.linkedChat(input.chatId)) return "unbound";
    if (!db.channels.firstSeenUpdate("telegram", input.updateId)) return "duplicate";
    const card = db.channels.approvalCardOf(input.approvalId);
    const approval = card === null ? null : db.approvals.get(input.approvalId);
    if (card === null || approval === null || approval.botId !== card.botId) return "not_found";
    // 分档按此刻重算（不信出卡时记的那一档；两者一致时结果相同）
    const tier = telegramApprovalTier(approval, approvalSurfacesOf);
    if (tier !== "inline") return tier;
    if (approval.status !== "pending") return "not_pending";
    if (!telegramApprovalOpen(approval, Date.parse(card.sentAt), this.deps.now().getTime())) {
      const linked = this.outbox.linked();
      if (linked !== null) await this.editCard(linked, card.messageId, approval);
      return "expired";
    }
    const answer = await this.deps.answerApproval(card.botId, approval.id, input.approved);
    if (!answer.ok) {
      // 用例服务没答成：照实说原因（review T6），不笼统归成「已处理」
      console.warn(
        JSON.stringify({
          event: "channel_approval_answer_refused",
          result: answer.error,
          user_id: this.deps.ownerId(),
        }),
      );
      // 交易审批归交易执行环境结算（SIG-88）：Telegram 按钮不结算它，同「只能回手机批」
      return answer.error === "phone_required" || answer.error === "execution_authority"
        ? "to_phone"
        : answer.error;
    }
    if (answer.approval.status === "denied") return "declined";
    return answer.approval.status === "failed" ? "failed" : "approved";
  }
}
