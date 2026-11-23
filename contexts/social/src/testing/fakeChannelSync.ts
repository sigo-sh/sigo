// `@sigla/social/testing`：内存假 SocialDirectConversation DO（SIGLA-1929）。跑真 schema（`node:sqlite` + `CHANNEL_SCHEMA_MIGRATIONS`）与真判定
//（`application/sync/channelSync`），只有传输是假的：`open` 直接回调、每次写入后给在线的连接推增量帧。连接器的契约测试跑在它上面，
// 社交实现票接上真 WS 时判定代码不变。
//
// 不模拟的：D1 的 `channels.last_message_*` 回写、多成员权限；`last_read_seq` 以 userId 为键存内存（线上在 SOCIAL_DB）。
import type {
  ChannelSyncSink,
  ChannelSyncTransport,
} from "../application/ports/channelSyncTransport";
import {
  appendChannelMessage,
  changedChannelMessagesSince,
  editChannelMessage,
  invalidateChannelReplicas,
  loadOlderChannelMessages,
  planChannelSync,
  type AppendChannelMessageInput,
} from "../application/sync/channelSync";
import {
  CHANNEL_DELTA_FRAME,
  CHANNEL_PAGE_SIZE,
  type ChannelMessageView,
} from "../domain/value-objects/channelSyncProtocol";
import { readChannelHead } from "../infrastructure/sqlite/channelHead";
import { migrateChannelSchema } from "../infrastructure/sqlite/migrate";
import { CHANNEL_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/migrations";
import type { ChannelStorage } from "../infrastructure/sqlite/sqlStorage";
import { createNodeSqliteStorage } from "./nodeSqliteStorage";

export interface FakeChannelSync {
  readonly channelId: string;
  readonly storage: ChannelStorage;
  /** 以某个成员的身份拿到传输（`last_read_seq` 按成员记）。 */
  readonly transportFor: (userId: string) => ChannelSyncTransport;
  /** 服务端侧写入：追加一条文字消息，推增量帧给在线连接。 */
  readonly append: (
    input: Omit<AppendChannelMessageInput, "kind" | "createdAt"> & { readonly createdAt?: string },
  ) => ChannelMessageView;
  readonly edit: (seq: number, body: string) => ChannelMessageView;
  /** 使所有旧副本作废（`reset_version` 推到当前 version）。 */
  readonly invalidateReplicas: () => void;
  readonly lastReadSeqOf: (userId: string) => number;
  /** 当前在线连接数（测试断言关闭）。 */
  readonly openConnections: () => number;
}

interface Connection {
  readonly userId: string;
  readonly sink: ChannelSyncSink;
  /** 这条连接已推到的版本。 */
  pushedVersion: number;
}

export function createFakeChannelSync(
  options: {
    readonly channelId?: string;
    readonly now?: () => Date;
  } = {},
): FakeChannelSync {
  const channelId = options.channelId ?? "channel-1";
  const now = options.now ?? (() => new Date("2026-11-03T00:00:00.000Z"));
  const storage = createNodeSqliteStorage();
  migrateChannelSchema(storage, CHANNEL_SCHEMA_MIGRATIONS, now);
  const lastRead = new Map<string, number>();
  const connections = new Set<Connection>();

  const readSeqOf = (userId: string) => lastRead.get(userId) ?? 0;

  /** 每次写入后：按各连接已推到的版本出 delta；变更超量 / 早于重置点 → 以同步帧发 reset。 */
  function broadcast(): void {
    const head = readChannelHead(storage);
    for (const connection of connections) {
      if (connection.pushedVersion < head.resetVersion) {
        connection.sink.onFrame(planChannelSync(storage, null, readSeqOf(connection.userId)));
      } else {
        const changed = changedChannelMessagesSince(
          storage,
          connection.pushedVersion,
          CHANNEL_PAGE_SIZE + 1,
        );
        connection.sink.onFrame(
          changed.length > CHANNEL_PAGE_SIZE
            ? planChannelSync(storage, null, readSeqOf(connection.userId))
            : { type: CHANNEL_DELTA_FRAME, messages: changed, version: head.version },
        );
      }
      connection.pushedVersion = head.version;
    }
  }

  const transportFor = (userId: string): ChannelSyncTransport => ({
    open: (id, since, sink) => {
      if (id !== channelId) throw new Error(`unknown channel ${id}`);
      const frame = planChannelSync(storage, since, readSeqOf(userId));
      const connection: Connection = { userId, sink, pushedVersion: frame.version };
      connections.add(connection);
      sink.onConnected(true);
      sink.onFrame(frame);
      return () => {
        connections.delete(connection);
        sink.onConnected(false);
      };
    },
    loadOlder: (id, beforeSeq, limit) =>
      Promise.resolve(
        id === channelId ? loadOlderChannelMessages(storage, beforeSeq, limit) : null,
      ),
    markRead: (id, seq) => {
      if (id === channelId) lastRead.set(userId, Math.max(readSeqOf(userId), seq));
      return Promise.resolve();
    },
  });

  return {
    channelId,
    storage,
    transportFor,
    append: (input) => {
      const message = appendChannelMessage(storage, {
        ...input,
        kind: "text",
        createdAt: input.createdAt ?? now().toISOString(),
      });
      broadcast();
      return message;
    },
    edit: (seq, body) => {
      const message = editChannelMessage(storage, { seq, body, editedAt: now().toISOString() });
      broadcast();
      return message;
    },
    invalidateReplicas: () => {
      invalidateChannelReplicas(storage);
      broadcast();
    },
    lastReadSeqOf: readSeqOf,
    openConnections: () => connections.size,
  };
}
