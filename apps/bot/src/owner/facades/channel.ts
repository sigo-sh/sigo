import { RpcTarget } from "cloudflare:workers";

import type { TelegramAddress, TelegramUntrustedFragment } from "@sigla/bot/server";

import type { OwnerKernel } from "../kernel/OwnerKernel";
import type {
  ChannelApprovalOutcome,
  ChannelInboundOutcome,
  ChannelStopOutcome,
} from "../ownerChannel";

/**
 * Channel（核心，ADR-0306）：Telegram 私聊入站。Worker 已核过 secret token、按身份索引 DO 路由到这里；本 DO 再核一遍自己记的 Channel
 * 身份（权威）。不走会话，所有者非活跃即 `owner_inactive`。
 */
export class ChannelFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** 私聊里所有者亲手打的文本（SIGLA-2467，ADR-0306 §8）。 */
  async receiveTelegramText(
    input: TelegramAddress & {
      readonly messageId: number;
      readonly text: string;
      /** 转发 / 外部引用的第三方内容（SIGLA-2470）：非空即该轮开局污染。 */
      readonly untrusted: readonly TelegramUntrustedFragment[];
    },
  ): Promise<ChannelInboundOutcome | "owner_inactive"> {
    if (!this.#k.ownerActive()) return "owner_inactive";
    return this.#k.channel.receive(input);
  }

  /** 所有者本人的一条语音（SIGLA-2474，ADR-0306 §10）：认人、核时长后即返回，下载 + 转写 + 提交在本 DO 里接着做。 */
  receiveTelegramVoice(
    input: TelegramAddress & { readonly fileId: string; readonly durationSeconds: number },
  ): ChannelInboundOutcome | "owner_inactive" {
    if (!this.#k.ownerActive()) return "owner_inactive";
    return this.#k.channel.voice(input);
  }

  /** 所有者发来 v1 不收的媒体（ADR-0306 §6）——回「暂不支持」，不起 Run。 */
  receiveTelegramUnsupported(input: TelegramAddress): ChannelInboundOutcome | "owner_inactive" {
    if (!this.#k.ownerActive()) return "owner_inactive";
    return this.#k.channel.unsupported(input);
  }

  /** 所有者在私聊里拉黑了平台 bot（SIGLA-2473）：身份停用、连接转 `needs_reauth`；按 `update_id` 去重。 */
  telegramBlocked(input: {
    readonly updateId: number;
    readonly chatId: string;
  }): "suspended" | "ignored" {
    const k = this.#k;
    if (k.purger.purged || k.db.owner.get() === null) return "ignored";
    return k.channel.binding.blocked(input.chatId, input.updateId);
  }

  /** 别的所有者 DO 来核陈旧索引（1:1，SIGLA-2473）：本所有者是不是真持有这个 Telegram 身份。所有者 DO 是权威。 */
  holdsTelegramIdentity(fromId: string): boolean {
    const k = this.#k;
    if (k.purger.purged || k.db.owner.get() === null) return false;
    return k.channel.binding.holds(fromId);
  }

  /** 所有者点了 Telegram 审批卡上的批准 / 拒绝（SIGLA-2471，ADR-0306 §7）：通过 Channel 侧各项核对才以结算端 `telegram` 答卡。 */
  async answerTelegramApproval(
    input: TelegramAddress & { readonly approvalId: string; readonly approved: boolean },
  ): Promise<ChannelApprovalOutcome | "owner_inactive"> {
    if (!this.#k.ownerActive()) return "owner_inactive";
    return this.#k.channel.approvals.settle(input);
  }

  /** 所有者点了流式草稿上的停止（SIGLA-2469）：取消走与 App 停止同一条（Think 中止该 operation）。 */
  async stopTelegramGeneration(input: {
    readonly chatId: string;
    readonly messageThreadId: number | null;
    readonly draftId: number;
  }): Promise<ChannelStopOutcome | "owner_inactive"> {
    if (!this.#k.ownerActive()) return "owner_inactive";
    return this.#k.channel.stop(input);
  }
}
