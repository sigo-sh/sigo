// SocialDirectConversation DO schema v1 的约束级测试（SIGLA-1922「不变量清单」中归 DO 的几条）。
// 每条不变量至少一个「合规写入通过 + 违规写入被库拒绝」的用例；写法即 ADR-0235 协议契约里处理器的唯一写法。
import { beforeEach, describe, expect, it } from "vitest";

import {
  ATTACHMENT_KINDS,
  CARD_KINDS,
  MESSAGE_KINDS,
  type ChannelHead,
  type MessageKind,
} from "../../domain/social.types";
import { createNodeSqliteStorage } from "../../testing/nodeSqliteStorage";
import { readChannelHead } from "./channelHead";
import { currentChannelSchemaVersion, migrateChannelSchema } from "./migrate";
import { CHANNEL_SCHEMA_MIGRATIONS } from "./migrations";
import { SCHEMA_V1_STATEMENTS } from "./schema/schemaV1";
import type { ChannelStorage, SqlValue } from "./sqlStorage";

const AT = "2026-11-03T00:00:00.000Z";
let storage: ChannelStorage;

function exec(query: string, ...bindings: SqlValue[]) {
  return storage.sql.exec(query, ...bindings).toArray();
}

/** 处理器的追加写法：先 bump head，再以新的 last_seq / version 插入。 */
function append(
  messageId: string,
  options: { kind?: MessageKind; body?: string | null; cardKind?: string | null } = {},
): number {
  return storage.transactionSync(() => {
    exec("UPDATE channel_head SET version = version + 1, last_seq = last_seq + 1 WHERE id = 1");
    const head = readChannelHead(storage);
    exec(
      `INSERT INTO messages (seq, message_id, version, sender_id, kind, body, card_kind, created_at)
       VALUES (?, ?, ?, 'user-a', ?, ?, ?, ?)`,
      head.lastSeq,
      messageId,
      head.version,
      options.kind ?? "text",
      options.body === undefined ? "hello" : options.body,
      options.cardKind ?? null,
      AT,
    );
    return head.lastSeq;
  });
}

/** 处理器的修改写法：bump head，把被动的消息盖上新版本，再做 `then`。 */
function touch(seq: number, then?: () => void): ChannelHead {
  return storage.transactionSync(() => {
    exec("UPDATE channel_head SET version = version + 1 WHERE id = 1");
    exec(
      "UPDATE messages SET version = (SELECT version FROM channel_head WHERE id = 1) WHERE seq = ?",
      seq,
    );
    then?.();
    return readChannelHead(storage);
  });
}

beforeEach(() => {
  storage = createNodeSqliteStorage();
  migrateChannelSchema(storage, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT));
});

describe("迁移", () => {
  it("新库跑到最新版本，重跑不重复应用", () => {
    expect(currentChannelSchemaVersion(storage)).toBe(CHANNEL_SCHEMA_MIGRATIONS.length);
    expect(migrateChannelSchema(storage, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(AT))).toEqual(
      [],
    );
  });

  it("同步头初始为 0", () => {
    expect(readChannelHead(storage)).toEqual({ version: 0, resetVersion: 0, lastSeq: 0 });
  });

  it("CHECK 的枚举与 domain 常量逐字一致", () => {
    const ddl = SCHEMA_V1_STATEMENTS.join("\n");
    const inList = (values: readonly string[]) => `IN (${values.map((v) => `'${v}'`).join(",")})`;
    expect(ddl).toContain(`kind ${inList(MESSAGE_KINDS)}`);
    expect(ddl).toContain(`card_kind ${inList(CARD_KINDS)}`);
    expect(ddl).toContain(`kind ${inList(ATTACHMENT_KINDS)}`);
  });
});

describe("messages.message_id 唯一（幂等键）", () => {
  it("同一 message_id 第二次插入被拒，整个写入回滚、head 不前进", () => {
    append("01J000000000000000000000A1");
    expect(() => append("01J000000000000000000000A1")).toThrow(/UNIQUE/);
    expect(readChannelHead(storage)).toEqual({ version: 1, resetVersion: 0, lastSeq: 1 });
  });
});

describe("messages.seq 严格递增", () => {
  it("未读游标从 0 起，首条消息不能占用序号 0", () => {
    exec("UPDATE channel_head SET version = 1 WHERE id = 1");
    expect(() =>
      exec(
        "INSERT INTO messages (seq, message_id, version, sender_id, kind, body, created_at) VALUES (0, 'm0', 1, 'u', 'text', 'x', ?)",
        AT,
      ),
    ).toThrow(/CHECK/);
  });

  it("按协议追加得到 1, 2, 3", () => {
    expect([append("m1"), append("m2"), append("m3")]).toEqual([1, 2, 3]);
  });

  it("不先 bump head 直接插入被拒", () => {
    append("m1");
    expect(() =>
      exec(
        "INSERT INTO messages (seq, message_id, version, sender_id, kind, body, created_at) VALUES (2, 'm2', 1, 'u', 'text', 'x', ?)",
        AT,
      ),
    ).toThrow(/bump channel_head first/);
  });

  it("seq 不等于 head.last_seq（含不写 seq 让库自增）被拒", () => {
    storage.transactionSync(() => {
      exec("UPDATE channel_head SET version = version + 1, last_seq = last_seq + 1 WHERE id = 1");
    });
    expect(() =>
      exec(
        "INSERT INTO messages (seq, message_id, version, sender_id, kind, body, created_at) VALUES (5, 'm', 1, 'u', 'text', 'x', ?)",
        AT,
      ),
    ).toThrow(/bump channel_head first/);
    expect(() =>
      exec(
        "INSERT INTO messages (message_id, version, sender_id, kind, body, created_at) VALUES ('m', 1, 'u', 'text', 'x', ?)",
        AT,
      ),
    ).toThrow(/bump channel_head first/);
  });

  it("seq 不可改", () => {
    append("m1");
    expect(() =>
      storage.transactionSync(() => {
        exec("UPDATE channel_head SET version = version + 1 WHERE id = 1");
        exec("UPDATE messages SET seq = 9, version = 2 WHERE seq = 1");
      }),
    ).toThrow(/immutable/);
  });

  it("head.last_seq 不能回退", () => {
    append("m1");
    expect(() => exec("UPDATE channel_head SET last_seq = 0 WHERE id = 1")).toThrow(/forward/);
  });
});

describe("messages.version ≤ channel_head.version", () => {
  it("表情与置顶不能通过 UPDATE 绕过消息版本盖戳", () => {
    const seq = append("m1");
    touch(seq, () => {
      exec(
        "INSERT INTO message_reactions (seq, user_id, emoji, created_at) VALUES (?, 'u', '👍', ?)",
        seq,
        AT,
      );
      exec("INSERT INTO channel_pins (seq, pinned_by, pinned_at) VALUES (?, 'u', ?)", seq, AT);
    });
    append("m2");
    expect(() => exec("UPDATE message_reactions SET emoji = '👋' WHERE seq = ?", seq)).toThrow(
      /delete and insert/,
    );
    expect(() => exec("UPDATE channel_pins SET pinned_by = 'other' WHERE seq = ?", seq)).toThrow(
      /delete and insert/,
    );
  });

  it("插入时 version 超过 head 被拒", () => {
    storage.transactionSync(() => {
      exec("UPDATE channel_head SET version = version + 1, last_seq = last_seq + 1 WHERE id = 1");
    });
    expect(() =>
      exec(
        "INSERT INTO messages (seq, message_id, version, sender_id, kind, body, created_at) VALUES (1, 'm', 2, 'u', 'text', 'x', ?)",
        AT,
      ),
    ).toThrow(/bump channel_head first/);
  });

  it("编辑 / 软删按协议盖新版本通过", () => {
    const seq = append("m1");
    const head = touch(seq, () =>
      exec("UPDATE messages SET body = NULL, deleted_at = ? WHERE seq = ?", AT, seq),
    );
    const [row] = exec("SELECT version, body FROM messages WHERE seq = ?", seq);
    expect(row).toEqual({ version: head.version, body: null });
  });

  it("修改不 bump head、或把 version 盖到 head 之上，均被拒", () => {
    // 被改的消息不在 head 版本上（后面还有一条）；恰在 head 上时库层分不出漏 bump，见 schemaV1 头注。
    const seq = append("m1");
    append("m2");
    expect(() => exec("UPDATE messages SET body = 'edited' WHERE seq = ?", seq)).toThrow(
      /bumped head version/,
    );
    expect(() =>
      exec("UPDATE messages SET body = 'edited', version = 99 WHERE seq = ?", seq),
    ).toThrow(/bumped head version/);
  });

  it("表情与置顶要求被动的消息已盖上本次 head 版本", () => {
    const seq = append("m1");
    append("m2");
    expect(() =>
      exec(
        "INSERT INTO message_reactions (seq, user_id, emoji, created_at) VALUES (?, 'u', '👍', ?)",
        seq,
        AT,
      ),
    ).toThrow(/stamp the message/);
    touch(seq, () => {
      exec(
        "INSERT INTO message_reactions (seq, user_id, emoji, created_at) VALUES (?, 'u', '👍', ?)",
        seq,
        AT,
      );
      exec("INSERT INTO channel_pins (seq, pinned_by, pinned_at) VALUES (?, 'u', ?)", seq, AT);
    });
    append("m3");
    expect(() => exec("DELETE FROM channel_pins WHERE seq = ?", seq)).toThrow(/stamp the message/);
    touch(seq, () => exec("DELETE FROM channel_pins WHERE seq = ?", seq));
    expect(exec("SELECT seq FROM channel_pins")).toEqual([]);
  });
});

describe("channel_head.reset_version ≤ version", () => {
  it("reset_version 超过 version 被拒，等于 version 通过", () => {
    append("m1");
    expect(() => exec("UPDATE channel_head SET reset_version = 2 WHERE id = 1")).toThrow(/CHECK/);
    exec("UPDATE channel_head SET reset_version = 1 WHERE id = 1");
    expect(readChannelHead(storage).resetVersion).toBe(1);
  });

  it("同步头是单行、不可删", () => {
    expect(() =>
      exec("INSERT INTO channel_head (id, version, reset_version, last_seq) VALUES (2, 0, 0, 0)"),
    ).toThrow(/CHECK/);
    expect(() => exec("DELETE FROM channel_head")).toThrow(/permanent/);
  });
});

describe("消息永久保留，软删只清正文", () => {
  it("DELETE 被拒", () => {
    append("m1");
    expect(() => exec("DELETE FROM messages")).toThrow(/permanent/);
  });

  it("软删但留着正文被拒", () => {
    const seq = append("m1");
    expect(() =>
      touch(seq, () => exec("UPDATE messages SET deleted_at = ? WHERE seq = ?", AT, seq)),
    ).toThrow(/CHECK/);
  });

  it("文本消息必须有正文；卡片消息必须有 card_kind，非卡片不得带", () => {
    expect(() => append("m1", { body: null })).toThrow(/CHECK/);
    expect(() => append("m2", { kind: "card", body: null })).toThrow(/CHECK/);
    expect(() => append("m3", { kind: "text", cardKind: "order" })).toThrow(/CHECK/);
    expect(append("m4", { kind: "card", body: null, cardKind: "strategy" })).toBe(1);
  });
});
