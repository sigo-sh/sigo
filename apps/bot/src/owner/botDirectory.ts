import {
  BOT_WS_CLOSE,
  randomBotAvatar,
  toBotView,
  type BotView,
  type CreateBotRequest,
  type UpdateBotRequest,
} from "@sigla/bot/server";
import { DEFAULT_HL_GRANT, initialGrantsForNewBot } from "@sigla/connectors/server";
import type { SkillAutoDisabled } from "@sigla/skills/server";

import { botOfConnection } from "./BotRouter";
import type { OwnerKernel } from "./kernel/OwnerKernel";
import type { FromTemplateRequest, TemplateInstantiationResult } from "./templateInstantiation";

/** Bot 的增删改（核心 Bot + 各能力随之联动：初始授予、skill 可见范围、Routine、产物、Telegram topic、连接）。 */
export class BotDirectory {
  private readonly k: OwnerKernel;

  constructor(k: OwnerKernel) {
    this.k = k;
  }

  /** 自建 bot。没接模型也能建（发消息时才回 `no_credential`）。 */
  create(input: CreateBotRequest): BotView {
    const { db } = this.k;
    // 两次写之间没有 await：DO 把同一同步段里的写合成一次提交，不会只落下没有授予的 bot。
    const bot = db.bots.create({
      name: input.name,
      instructions: input.instructions,
      avatar: input.avatar ?? randomBotAvatar(),
      templateKey: null,
      templateVersion: null,
    });
    db.connections.setGrants(
      initialGrantsForNewBot(db.connections.list(), bot.botId, DEFAULT_HL_GRANT),
    );
    this.syncTelegramTopics(() => this.k.channel.outbox.botCreated());
    return toBotView(bot);
  }

  /** 模板实例化（Bot + 预置 Routine，之后与模板脱钩）。 */
  async createFromTemplate(request: FromTemplateRequest): Promise<TemplateInstantiationResult> {
    const result = await this.k.templates.instantiate(request, await this.k.routineRuns.limits());
    if (result.ok) this.syncTelegramTopics(() => this.k.channel.outbox.botCreated());
    return result;
  }

  /** 改名字 / 职能说明 / 头像 / 静音通知，下一次模型调用即生效。null = 不是本所有者的 bot。 */
  update(botId: string, patch: UpdateBotRequest): BotView | null {
    const { db } = this.k;
    const before = db.bots.get(botId);
    if (before === null) return null;
    db.bots.update(botId, {
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.instructions === undefined ? {} : { instructions: patch.instructions }),
      ...(patch.avatar === undefined ? {} : { avatar: patch.avatar }),
      ...(patch.notificationsMuted === undefined
        ? {}
        : { notificationsMuted: patch.notificationsMuted }),
    });
    const updated = db.bots.get(botId);
    if (updated !== null && updated.name !== before.name) {
      this.syncTelegramTopics(() => this.k.channel.outbox.botRenamed(botId));
    }
    return updated === null ? null : toBotView(updated);
  }

  /**
   * 先经 Think 硬删线程（撤销在跑的 operation、删光 transcript），再在一个事务里删 bot 行并经外键级联删 Routine / 条件状态 / Run / tool 明细；
   * 最后断开该 bot 的连接。Think 的 session API 是异步的，进不了同一个 SQLite 事务——线程先删：中途失败最多留下一个线程已空的 bot，可重试，
   * 不会留下孤儿对话内容。回因可见范围变空被自动停用的 skill；bot 不存在 → null。
   */
  async delete(botId: string): Promise<SkillAutoDisabled[] | null> {
    const { k } = this;
    const { db } = k;
    const bot = db.bots.get(botId);
    if (bot === null) return null;
    // 产物对象在 R2，SQL 外键带不走（SIGLA-2203）：先记键，行随 bot 级联删之后删对象（删失败只留痕，孤儿对象不影响线程）。
    const artifactKeys = db.computerArtifacts.r2KeysOfBot(botId);
    await k.routines.disarmBot(botId);
    await k.runtime.destroyThread(bot);
    // skill 可见范围联动（ADR-0307 §3.3）：与删 bot 行之间没有 await，同一段同步执行；指定集合因此变空的自动停用、写审计
    const disabledSkills = k.skills.removeBot(botId);
    // Telegram topic 映射随 bots 外键级联删：先取 thread id，删完再删 topic（SIGLA-2468）
    const telegramTopic = db.channels.topicOf(botId);
    // connectors 的授予 / 对外写账本 / connector 调用账同理（SIG-143）
    db.connections.removeBot(botId);
    db.routines.removeBot(botId);
    // 云电脑产物行同理（SIG-140；R2 对象的键上面已取，行删后再删对象）
    db.computerArtifacts.deleteForBot(botId);
    db.bots.delete(botId);
    this.syncTelegramTopics(() => k.channel.outbox.botDeleted(telegramTopic));
    await k.computers.deleteArtifactObjects(artifactKeys);
    await k.routines.syncConditionTicks();
    k.chats.get(botId)?.dispose();
    k.chats.delete(botId);
    k.router.forget(botId);
    for (const connection of k.webSockets.getConnections()) {
      if (botOfConnection(connection) === botId) {
        connection.close(BOT_WS_CLOSE.botDeleted, "BOT_DELETED");
      }
    }
    return disabledSkills;
  }

  /**
   * bot 增删改同步 Telegram 私聊 topic（SIGLA-2468，ADR-0306 §4）：挂到 DO 事件循环上，不拖慢 App 的请求；失败只留痕（发消息时
   * topic 不在会重建）。没绑 Telegram 的所有者在 `OwnerChannel` 里直接返回。
   */
  private syncTelegramTopics(task: () => Promise<void>): void {
    this.k.background("telegram_topic_sync_failed", task(), "warn");
  }
}
