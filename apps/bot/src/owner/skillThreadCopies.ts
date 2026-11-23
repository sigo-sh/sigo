// 硬删 skill 的线程副本清除（SIGLA-2485，ADR-0307 §3.3）：复用 ADR-0299「断开即清」的落盘路径——热尾的消息经 Think 的
// `getMessage` / `updateMessage` 原地改写（续行分块、内容摘要与在连客户端的更新帧都由 SDK 处理），冷归档里的按代改写 R2 对象并重建
// 回读索引（ADR-0328 §3）。判定规则在 `@sigla/bot/server` 的纯函数里，这里只编排存储。
//
// 待清 = `skill_thread_refs` 里 skill 已不在库里的行：硬删事务只删库表，副本换完占位才删索引行。硬删后当场处理一次，中途被驱逐的由日常
// 生命周期节拍接着做。`read` 的副本在 `read_skill` 的 tool part 里，换成 `[skill removed]`；点名 / 预载在消息上只钉
// `{ skillId, version }`，投影按版本现取，版本随硬删删掉即渲染占位，消息不用改。bot 据此写的助手正文保留。找不到消息（bot 已删 /
// 线程已清）同样当作已处理。删除时还在跑、读过它的 Run 收尾才写索引，那份副本由下一拍清。

import type { Bot } from "@sigla/bot/server";
import { removeSkillReadCopies, type SkillThreadRef } from "@sigla/skills/server";

import { archivedStoredMessage, type ColdArchive } from "./coldArchive";
import type { RetentionSession } from "./connectorRetention";
import type { OwnerStores } from "./ownerStores";
import type { ThreadIndexer } from "./threadIndex";

/** 一批至多处理这么多条索引；一次至多跑这么多批，剩下的留给下一拍。 */
const BATCH = 200;
const MAX_BATCHES = 10;

export interface SkillThreadCopiesDeps {
  readonly db: () => OwnerStores;
  readonly session: (name: string, anyMessageId: string) => Promise<RetentionSession>;
  readonly archive: () => ColdArchive;
  readonly threadIndex: () => ThreadIndexer;
}

export class SkillThreadCopies {
  private readonly deps: SkillThreadCopiesDeps;

  constructor(deps: SkillThreadCopiesDeps) {
    this.deps = deps;
  }

  /** 待清索引落到线程里，处理完删行（一次至多 {@link MAX_BATCHES} 批）。回换了几个 tool part。 */
  async clearRemoved(): Promise<number> {
    let removed = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const pending = this.deps.db().skills.removedThreadRefs(BATCH);
      if (pending.length === 0) break;
      removed += await this.clearBatch(pending);
      if (pending.length < BATCH) break;
    }
    return removed;
  }

  private async clearBatch(pending: readonly SkillThreadRef[]): Promise<number> {
    const db = this.deps.db();
    let removed = 0;
    const byBot = new Map<string, SkillThreadRef[]>();
    for (const ref of pending) {
      const refs = byBot.get(ref.botId);
      if (refs === undefined) byBot.set(ref.botId, [ref]);
      else refs.push(ref);
    }
    for (const [botId, refs] of byBot) {
      const bot = db.bots.get(botId);
      const reads = refs.filter((ref) => ref.kind === "read");
      if (bot !== null && reads.length > 0) removed += await this.clearThread(bot, reads);
      // 每个 bot 清完即删它的索引行：中途被驱逐时已完成的 bot 不重做
      db.skills.forgetThreadRefs(refs);
    }
    return removed;
  }

  private async clearThread(bot: Bot, refs: readonly SkillThreadRef[]): Promise<number> {
    const skillsByMessage = new Map<string, Set<string>>();
    for (const ref of refs) {
      const skills = skillsByMessage.get(ref.messageId) ?? new Set<string>();
      skills.add(ref.skillId);
      skillsByMessage.set(ref.messageId, skills);
    }
    let removed = 0;
    const ids = [...skillsByMessage.keys()];
    const session = bot.sessionName;
    for (const id of this.deps.db().thinkTranscript.existingIds(session, ids)) {
      const handle = await this.deps.session(session, id);
      const message = await handle.getMessage(id);
      if (message === null) continue;
      const result = removeSkillReadCopies(message, skillsByMessage.get(id) ?? new Set());
      if (result === null) continue;
      await handle.updateMessage(result.message);
      removed += result.removed;
    }
    const changed = await this.deps
      .archive()
      .rewrite(bot, this.deps.db().archiveIndex.locate(bot.botId, ids), (message) => {
        const result = removeSkillReadCopies(message, skillsByMessage.get(message.id) ?? new Set());
        if (result === null) return null;
        removed += result.removed;
        return result.message;
      });
    this.deps.threadIndex().indexArchived(
      bot,
      changed.flatMap((row) => archivedStoredMessage(row) ?? []),
    );
    return removed;
  }
}
