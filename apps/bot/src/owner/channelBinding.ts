/**
 * Channel 身份的绑定生命周期（ADR-0306 §3 / §8 / §12，从 `ownerChannel.ts` 拆出，SIGLA-2466 review T4）：
 * - 1:1：一个 Telegram 账号只绑一个所有者（身份索引 DO 认领；索引指向的所有者已不持有 → 视为陈旧，按代次 compare-and-release 后再认领，
 *   review T5），一个所有者每网只绑一个 Telegram 账号（第二个账号在 connector 层直接拒，review S5）；
 * - 拉黑（出站 403 / `my_chat_member` 变 kicked）→ 身份停用 + 连接 `needs_reauth`；同一账号重新绑定即恢复，topic 映射保留；
 * - 解绑（App 连接页 / 回执按钮 / 清除所有者数据）→ 释放身份索引 DO、清身份 / topic 映射 / 去重记录，之后按未绑定处理。
 */
import { telegramIdentityName, type TelegramIdentity } from "../channel/TelegramIdentity";
import type { ChannelOutbox } from "./channelOutbox";
import type { OwnerStores } from "./ownerStores";

export interface ChannelBindingDeps {
  readonly db: () => OwnerStores;
  readonly ownerId: () => string;
  readonly identities: DurableObjectNamespace<TelegramIdentity>;
  /** 这个 chat 上有没有活着的 `telegram` 连接（connector 与 Channel 同一次绑定、同一次解绑，ADR-0306 §3 / §12）。 */
  readonly linkedChat: (chatId: string) => boolean;
  /** 别的所有者是不是真持有这个 Telegram 身份（问它的所有者 DO——权威；身份索引可能陈旧）。 */
  readonly heldElsewhere: (ownerId: string, fromId: string) => Promise<boolean>;
  /** 把这个 chat 上的 `telegram` 连接转 `needs_reauth`（拉黑）。 */
  readonly markNeedsReauth: (chatId: string) => void;
}

/**
 * 绑定落成后 Channel 这一侧的结论：`established` 身份在用（新认领或同一账号恢复）/ `taken` 账号已归别的所有者（1:1）/ `another_account`
 * 本所有者已有另一个活着的 Telegram 账号（每网一个，ADR-0306 §3）。后两种调用方都撤回这次绑定。
 */
export type ChannelLinkOutcome = "established" | "taken" | "another_account";

// Telegram 侧话术是英文：ADR-0306 没定 Channel v1 的语言，bot Worker 也没有 i18n（同 Channel 其余话术、审批卡）。按 Telegram
// `from.language_code` 本地化另开票（review T7）。
/** 已解绑（ADR-0306 §12）：App 连接页解绑 / 清除所有者数据时发进私聊。 */
const UNLINKED_NOTICE =
  "Disconnected from Sigla. Messages you send here no longer reach your bots, and your bots can no longer message you here.";

export class ChannelBinding {
  private readonly deps: ChannelBindingDeps;
  private readonly outbox: ChannelOutbox;

  constructor(deps: ChannelBindingDeps, outbox: ChannelOutbox) {
    this.deps = deps;
    this.outbox = outbox;
  }

  private index(fromId: string) {
    return this.deps.identities.getByName(telegramIdentityName(fromId));
  }

  /**
   * 这个 Telegram 账号能不能绑给本所有者（1:1，ADR-0306 §3）：没人认领 / 本来就是本所有者 → 能；索引指向别的所有者 → 问它的所有者 DO，
   * 真持有 → 不能；已不持有（解绑 / 硬删时索引没清掉）→ 按读到的代次释放陈旧索引。释放不成（之间原所有者重新绑过）→ 不能。
   */
  async accountFree(fromId: string): Promise<boolean> {
    const index = this.index(fromId);
    const holder = await index.holder();
    if (holder === null || holder.ownerId === this.deps.ownerId()) return true;
    if (await this.deps.heldElsewhere(holder.ownerId, fromId)) return false;
    if (!(await index.releaseStale(holder))) return false;
    console.warn(
      JSON.stringify({ event: "channel_identity_stale_released", user_id: this.deps.ownerId() }),
    );
    return true;
  }

  /**
   * `telegram` 连接落成（新 chat 经所有者确认，或已绑过的 chat 写回）：私聊里 `chat.id` 恒等于 `from.id`（webhook 已核），故 Channel 身份 =
   * chat id。同一账号重新绑定即恢复在用（停用清掉，topic 映射不动）。
   *
   * 先写本 DO（权威）、再认领索引：别的所有者核陈旧索引时，只要看得到本所有者的这一代认领，问本 DO 就一定答「持有」——不会把刚认领的
   * 索引当陈旧释放掉（review T5）。认领输了就撤回本 DO 的这一笔。
   */
  async linked(chatId: string): Promise<ChannelLinkOutcome> {
    const ownerId = this.deps.ownerId();
    const db = this.deps.db();
    const current = db.channels.identity("telegram");
    if (current !== null && current !== chatId) {
      // 一个所有者每网只有一个 Telegram 账号：原账号的连接还活着 → 拒；已不在（异常残留）才让位
      if (this.deps.linkedChat(current)) return "another_account";
      await this.unlinked(current, { notify: false });
    }
    if (!(await this.accountFree(chatId))) return "taken";
    db.channels.setIdentity("telegram", chatId);
    const claim = await this.index(chatId).claim(ownerId);
    if (claim === "taken") {
      db.channels.clearIdentity("telegram");
      console.warn(JSON.stringify({ event: "channel_identity_taken", user_id: ownerId }));
      return "taken";
    }
    await this.outbox.serialTopics(() => this.outbox.ensureTopics(chatId));
    return "established";
  }

  /** 本所有者是否持有这个身份（别的所有者 DO 核陈旧索引时问）。 */
  holds(fromId: string): boolean {
    return this.deps.db().channels.identity("telegram") === fromId;
  }

  /**
   * 解绑（ADR-0306 §12）：这个 chat 是本所有者的 Channel 身份 → 释放身份索引 DO、清身份 / topic 映射 / 去重记录；`notify` 时给 Telegram 发
   * 「已解绑」（回执按钮解绑由按钮应答自己说，不重复）。索引释放失败只留痕：所有者 DO 已不持有，下一个认领者会按陈旧索引释放。
   */
  async unlinked(chatId: string, options: { readonly notify: boolean }): Promise<void> {
    const db = this.deps.db();
    if (db.channels.identity("telegram") !== chatId) return;
    db.channels.clearIdentity("telegram");
    await this.index(chatId)
      .release(this.deps.ownerId())
      .catch(() => {
        console.error(
          JSON.stringify({
            event: "channel_identity_release_failed",
            user_id: this.deps.ownerId(),
          }),
        );
      });
    if (options.notify) await this.outbox.send(chatId, null, UNLINKED_NOTICE);
  }

  /**
   * 清除所有者数据 / 硬删之前（ADR-0306 §12「先按解绑处理」）：释放身份索引并告诉 Telegram。索引释放失败就抛——让硬删整体重试，不留
   * 一个指向已删所有者的索引。
   */
  async releaseForPurge(): Promise<void> {
    const db = this.deps.db();
    const chatId = db.channels.identity("telegram");
    if (chatId === null) return;
    await this.index(chatId).release(this.deps.ownerId());
    db.channels.clearIdentity("telegram");
    await this.outbox.send(chatId, null, UNLINKED_NOTICE);
  }

  /**
   * 所有者拉黑了平台 bot（`my_chat_member` 变 kicked，或发送回 403）：身份停用、连接转 `needs_reauth`（ADR-0306 §8）。同一账号重新绑定
   * 即恢复。`updateId` 有值时按入站去重。
   */
  blocked(chatId: string, updateId: number | null = null): "suspended" | "ignored" {
    const db = this.deps.db();
    if (db.channels.identity("telegram") !== chatId) return "ignored";
    if (updateId !== null && !db.channels.firstSeenUpdate("telegram", updateId)) return "ignored";
    db.channels.suspendIdentity("telegram");
    this.deps.markNeedsReauth(chatId);
    console.warn(
      JSON.stringify({ event: "channel_identity_suspended", user_id: this.deps.ownerId() }),
    );
    return "suspended";
  }
}
