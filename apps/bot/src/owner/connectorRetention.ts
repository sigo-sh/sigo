// connector 内容留存的执行（SIGLA-2398，ADR-0299 §2 §3 §8）：把待换占位的 tool 调用（30 天到期 / 连接断开）落到线程里——热尾的
// assistant 行经 Think 的 `getMessage` / `updateMessage` 原地改写（续行分块、内容摘要与在连客户端的更新帧都由 SDK 处理），冷归档里的
// 按代改写 R2 对象并重建那几条的回读索引（ADR-0328 §3），对外写审批的意图与预览同步改写，到期 Run 的污染来源 `ref` 只留 id。判定与
// 改写规则在 `@sigla/bot/server` 的纯函数里，这里只编排存储。
//
// 节拍：日常生命周期节拍先推进过期水位再处理；断开连接后当场处理一次。一次至多处理 `BATCH` 条调用，处理不完留给下一拍（不逐条改热尾，
// 避免频繁破前缀缓存）。找不到消息的调用（bot 已删 / 线程已清）同样标成已处理。

import type { UIMessage } from "ai";

import type { ToolContract } from "@sigla/agent-tooling";
import type { Bot } from "@sigla/bot/server";
import {
  contentExpiredText,
  contentRemovedText,
  isContentConnectorTool,
  redactConnectorOutput,
  redactConnectorToolParts,
  taintSourcesIdOnly,
} from "@sigla/connectors/server";

import { connectorTitle } from "./botConnections";
import { archivedStoredMessage, type ColdArchive } from "./coldArchive";
import type { OwnerStores } from "./ownerStores";
import type { ThreadIndexer } from "./threadIndex";

/** 一拍至多处理这么多条调用。 */
const BATCH = 200;
/** 一拍至多改写这么多条到期 Run 的污染来源。 */
const TAINT_REF_BATCH = 500;

/** Think 会话里留存需要的两个方法（热尾）。 */
export interface RetentionSession {
  getMessage(id: string): Promise<UIMessage | null>;
  updateMessage(message: UIMessage): Promise<unknown>;
}

export interface ConnectorRetentionDeps {
  readonly db: () => OwnerStores;
  /** 热尾的 Think Session 句柄（`anyMessageId` 用来在句柄还没打开时借一次 O(1) 读把它打开）。 */
  readonly session: (name: string, anyMessageId: string) => Promise<RetentionSession>;
  readonly archive: () => ColdArchive;
  readonly threadIndex: () => ThreadIndexer;
  readonly contractOf: (toolName: string) => ToolContract | undefined;
  /** 留存时长（毫秒，KV 只许调短）。 */
  readonly ttlMs: () => Promise<number>;
  readonly now: () => Date;
}

export class ConnectorContentRetention {
  private readonly deps: ConnectorRetentionDeps;

  constructor(deps: ConnectorRetentionDeps) {
    this.deps = deps;
  }

  /** 日常节拍：推进过期水位（到期的调用标成 `expired`、到期 Run 的来源只留 id），再换占位。回换了几个 tool part。 */
  async sweep(): Promise<number> {
    const db = this.deps.db();
    const cutoff = new Date(this.deps.now().getTime() - (await this.deps.ttlMs()));
    db.connectorCalls.markExpired(cutoff);
    db.runs.rewriteTaintSourcesBefore(cutoff, taintSourcesIdOnly, TAINT_REF_BATCH);
    return this.clearPending();
  }

  /** 已标、还没换占位的调用（断开的优先）落到线程与审批上。回换了几个 tool part。 */
  async clearPending(): Promise<number> {
    const db = this.deps.db();
    const pending = db.connectorCalls.listPending(BATCH);
    if (pending.length === 0) return 0;
    let redacted = 0;
    const byBot = new Map<string, typeof pending>();
    for (const call of pending) byBot.set(call.botId, [...(byBot.get(call.botId) ?? []), call]);
    for (const [botId, calls] of byBot) {
      const bot = db.bots.get(botId);
      const placeholders = new Map(
        calls.map((call) => [
          call.toolCallId,
          call.clear === "disconnected"
            ? contentRemovedText(connectorTitle(call.connectorId))
            : contentExpiredText(connectorTitle(call.connectorId), call.calledAt),
        ]),
      );
      if (bot !== null) redacted += await this.redactThread(bot, calls, placeholders);
      this.redactApprovals(botId, placeholders);
    }
    db.connectorCalls.markCleared(pending.map((call) => call.seq));
    return redacted;
  }

  private async redactThread(
    bot: Bot,
    calls: readonly { readonly toolCallId: string; readonly calledAt: string }[],
    placeholders: ReadonlyMap<string, string>,
  ): Promise<number> {
    let redacted = 0;
    const contractOf = (name: string) =>
      isContentConnectorTool(name) ? this.deps.contractOf(name) : undefined;
    const windows = calls.map((call) => {
      const at = Date.parse(call.calledAt);
      return {
        id: call.toolCallId,
        from: at - CALL_MESSAGE_WINDOW_MS,
        to: at + CALL_MESSAGE_WINDOW_MS,
      };
    });
    const session = bot.sessionName;
    for (const id of this.deps.db().thinkTranscript.messagesWithToolCalls(session, windows)) {
      const handle = await this.deps.session(session, id);
      const message = await handle.getMessage(id);
      if (message === null) continue;
      const result = redactConnectorToolParts(message, placeholders, contractOf);
      if (result === null) continue;
      await handle.updateMessage(result.message);
      redacted += result.redacted;
    }
    // 冷归档：按落盘时刻窗口粗筛 assistant 行，整代读回后精确比对 tool part（ADR-0328 §3）
    const archived = this.deps.db().archiveIndex.assistantsWithin(
      bot.botId,
      windows.map((window) => ({
        from: new Date(window.from).toISOString(),
        to: new Date(window.to).toISOString(),
      })),
    );
    const changed = await this.deps.archive().rewrite(bot, archived, (message) => {
      const result = redactConnectorToolParts(message, placeholders, contractOf);
      if (result === null) return null;
      redacted += result.redacted;
      return result.message;
    });
    this.deps.threadIndex().indexArchived(
      bot,
      changed.flatMap((row) => archivedStoredMessage(row) ?? []),
    );
    return redacted;
  }

  /** 这些调用建的对外写审批：意图入参、卡上的对方内容与来源 ref 换掉（状态与结果不动）。 */
  private redactApprovals(botId: string, placeholders: ReadonlyMap<string, string>): void {
    const db = this.deps.db();
    for (const approval of db.approvals.listBySourceToolCalls(botId, [...placeholders.keys()])) {
      const placeholder = placeholders.get(approval.sourceToolCallId);
      const contract = this.deps.contractOf(approval.action);
      if (
        placeholder === undefined ||
        contract === undefined ||
        approval.kind !== "external_write" ||
        !isContentConnectorTool(approval.action)
      ) {
        continue;
      }
      const redacted = redactConnectorOutput(
        contract,
        { approvalId: approval.id, intent: approval.intent, preview: approval.preview },
        placeholder,
      ) as { readonly intent: unknown; readonly preview: unknown };
      db.approvals.rewriteContent(
        approval.id,
        redacted.intent,
        redacted.preview,
        taintSourcesIdOnly(approval.taintSources),
      );
    }
  }
}

/**
 * 一条 assistant 消息的落盘时间与它里面的 tool 调用至多隔多久（一个 Run 的上限远小于此）。调用 id 由模型服务商生成、不保证唯一（有的
 * 服务商按序编号），只认窗口内的行——相隔更远的轮次里同 id 的 tool part 不受牵连。
 */
const CALL_MESSAGE_WINDOW_MS = 6 * 60 * 60 * 1000;
