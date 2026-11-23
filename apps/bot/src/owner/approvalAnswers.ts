import { runLabelsOf, toApprovalView, type Approval, type ApprovalView } from "@sigla/bot/server";
import {
  connectionGrantNeedsAuthorization,
  PROPOSE_CONNECTION_GRANT_TOOL,
} from "@sigla/connectors/server";
import { routineIntentOf, type CreateRoutineRequest } from "@sigla/routines/server";
import { normalizeCatalogDescription, SAVE_SKILL_TOOL } from "@sigla/skills/server";

import type { OwnerIdentity, OwnerKernel } from "./kernel/OwnerKernel";
import type { AlarmParticipant } from "./routineAlarms";

export type AnswerApprovalResult =
  | ApprovalView
  | "not_pending"
  | "phone_required"
  | "invalid_edit"
  | "auto_own_not_offered"
  | "needs_authorization"
  | "execution_authority"
  | null;

/** 答卡时各能力的附加载荷（都可缺）。 */
export interface ApprovalAnswerExtras {
  /** 「Edit first」带修改批准 Routine 提案（只在 approved 时给）。 */
  readonly edited?: CreateRoutineRequest | undefined;
  /** 对外写卡上改过的字段（ADR-0290 §6）：并进存下的入参、按清单 schema 重新校验；不合规 → `invalid_edit`，卡不动。 */
  readonly fields?: Readonly<Record<string, unknown>> | undefined;
  /** 「批准并让此 bot 自动执行」（SIGLA-2395，ADR-0290 §6）：批准后把该 bot 对这个连接的确认方式切成 `auto_own`。 */
  readonly autoOwn?: boolean | undefined;
  /**
   * bot 自写 skill 卡上所有者补的目录描述（SIGLA-2490，ADR-0307 §8）：只认 `save_skill` 的卡；不合规（空、超长、控制字符）→ `invalid_edit`，
   * 卡不动。意图原样执行（不支持带修改批准）。
   */
  readonly skillCatalogDescription?: string | undefined;
}

/**
 * 审批的结算端编排（SIGLA-1831，ADR-0218 §3）：App 答卡前各能力的前置校验（连接补授权、对外写改字段 / 自动执行、skill 目录描述），结算后
 * 线程侧的收尾（Telegram 卡改结论、Run 标签、回执投影、推线程），以及 deadline / Telegram 卡按钮到点。
 */
export class ApprovalAnswers {
  private readonly k: OwnerKernel;
  readonly alarms: AlarmParticipant;

  constructor(k: OwnerKernel) {
    this.k = k;
    this.alarms = {
      callbacks: {
        // 审批 deadline 到点：待确认的收成 expired，已结算的是空操作。
        expireApproval: async (payload) => {
          if (k.purger.purged) return;
          await k.approvals.expire(payload.approvalId);
        },
        // Telegram 审批卡按钮到点（review S2）：仍待定的卡改成「回 App 处理」、撤按钮。
        expireTelegramApprovalCard: async (payload) => {
          if (k.purger.purged) return;
          await k.channel.approvals.cardExpired(payload.approvalId);
        },
      },
    };
  }

  /**
   * 用户在确认卡上批准 / 拒绝（SIGLA-1831）。会话已由 Worker 的 sessionGate 验过——这是唯一能让一张审批执行的入口；批准即同步执行那份已存
   * 的意图，不续跑模型。已答过 / 已过期 / 不存在 → `not_pending`；只能在手机上批准的（开实盘，SIGLA-2056）从别的端批准 →
   * `phone_required`、卡不动；null = 不是本所有者的 bot。
   */
  async answer(
    identity: OwnerIdentity,
    botId: string,
    approvalId: string,
    approved: boolean,
    extras: ApprovalAnswerExtras,
  ): Promise<AnswerApprovalResult> {
    const { db, connectors } = this.k;
    if (db.bots.get(botId) === null) return null;
    // 提议升连接授予（SIGLA-2396，ADR-0295 §9）：连接缺写 scope → 不结算，批准端先在这台设备上补授权（`PUT …/grants/:botId` 那条增量
    // 授权），回调成功后再批一次
    if (approved) {
      const approval = db.approvals.get(approvalId);
      if (
        approval?.botId === botId &&
        approval.status === "pending" &&
        approval.action === PROPOSE_CONNECTION_GRANT_TOOL &&
        connectionGrantNeedsAuthorization(this.k.connections.grantDeps(), approval) !== null
      ) {
        return "needs_authorization";
      }
    }
    let autoOwnConnection: string | null = null;
    if (extras.autoOwn === true) {
      const approval = db.approvals.get(approvalId);
      if (approval === null || approval.botId !== botId) return "not_pending";
      // 卡不出这个按钮（发出 / 污染 / 当时已是自动）：不动卡
      autoOwnConnection = connectors.externalWrites.autoOwnTarget(approval);
      if (autoOwnConnection === null) return "auto_own_not_offered";
    }
    let edit: { readonly intent: unknown; readonly payload: unknown } | undefined =
      extras.edited === undefined
        ? undefined
        : { intent: routineIntentOf(extras.edited), payload: extras.edited };
    if (extras.fields !== undefined) {
      const approval = db.approvals.get(approvalId);
      if (approval === null || approval.botId !== botId || approval.kind !== "external_write") {
        return "not_pending";
      }
      const intent = connectors.externalWrites.editedIntent(approval, extras.fields);
      if (intent === null) return "invalid_edit";
      // 执行表拿到的是改之前的意图（审计记收件人类字段的原值与改后值）；执行的是换进审批的新意图。
      edit = { intent, payload: approval.intent };
    }
    if (extras.skillCatalogDescription !== undefined) {
      const approval = db.approvals.get(approvalId);
      if (approval === null || approval.botId !== botId || approval.action !== SAVE_SKILL_TOOL) {
        return "not_pending";
      }
      const catalogDescription = normalizeCatalogDescription(extras.skillCatalogDescription);
      if (catalogDescription === null) return "invalid_edit";
      edit = { intent: approval.intent, payload: { catalogDescription } };
    }
    const answer = await this.k.approvals.answer(
      botId,
      approvalId,
      approved,
      identity.client,
      edit,
    );
    // 批准成立（不论执行结果）才切：已答过 / 过期的卡不改授予
    if (answer.ok && autoOwnConnection !== null && answer.approval.status !== "denied") {
      connectors.externalWrites.enableAutoOwn(answer.approval, autoOwnConnection, identity.client);
    }
    // 运营日志只记结局码（SIGLA-1646；不含意图内容）。
    console.warn(
      JSON.stringify({
        event: "approval_answered",
        user_id: identity.userId,
        client: identity.client,
        outcome: answer.ok ? answer.approval.status : answer.error,
      }),
    );
    if (answer.ok) return toApprovalView(answer.approval);
    if (answer.error === "phone_required" || answer.error === "execution_authority")
      return answer.error;
    return "not_pending";
  }

  /** 审批结算（`ApprovalService.onResolved`）后的线程侧收尾。 */
  resolved(approval: Approval): void {
    const { k } = this;
    // 对外写的拒绝 / 过期补一条审计（ADR-0290 §5）
    k.connectors.externalWrites.settledWithoutExecution(approval);
    // 策略部署来源的写没有 bot 线程（SIGLA-2041）：不打标签、不挂回执、不广播
    if (approval.botId === null) return;
    // 发到 Telegram 的卡改成结论、撤按钮（不论在哪一端结算，ADR-0306 §7，SIGLA-2471）
    k.background("channel_approval_edit_failed", k.channel.approvals.resolved(approval));
    this.labelRunFromReceipt(approval);
    // 回执挂在锚点消息上（投影）：锚点的版本 bump 了，增量帧才会带上它（SIGLA-1896）
    if (approval.receiptAfterMessageId !== null) {
      k.db.threadVersions.bump(approval.botId, [approval.receiptAfterMessageId], "projection");
    }
    void k.threads.pushThread(approval.botId).catch(() => {
      console.error(JSON.stringify({ event: "approval_broadcast_failed", user_id: k.ownerId() }));
    });
  }

  /** 写回执（审批结算）的 coin / oid 记成来源 Run 的标签（ADR-0242 §12：只取 tool 入参与写回执）。失败不挡结算。 */
  private labelRunFromReceipt(approval: Approval): void {
    if (approval.sourceRunId === null || approval.botId === null) return;
    try {
      this.k.db.runLabels.add(
        approval.botId,
        approval.sourceRunId,
        runLabelsOf([approval.intent, approval.result]),
      );
    } catch {
      console.error(JSON.stringify({ event: "run_label_failed", user_id: this.k.ownerId() }));
    }
  }
}
