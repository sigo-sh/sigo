/// <reference types="@cloudflare/vitest-pool-workers/types" />
// SOCIAL_DB 的约束级测试（SIGLA-1922「不变量清单」中归 D1 的几条）：每条不变量一组
// 「合规写入通过 + 违规写入被库拒绝」，跑在真 D1（外键、部分唯一索引、触发器）上。
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { SOCIAL_NOTIFICATION_KINDS } from "@sigla/social/server";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展，不生成运行时 namespace
  namespace Cloudflare {
    interface Env {
      SOCIAL_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const AT = "2026-11-03T00:00:00.000Z";
const db = () => env.SOCIAL_DB;
let nextId = 0;
const id = (prefix: string) => `${prefix}-${String(++nextId).padStart(4, "0")}`;

async function run(sql: string, ...values: unknown[]) {
  return db()
    .prepare(sql)
    .bind(...values)
    .run();
}

beforeAll(async () => {
  await applyD1Migrations(db(), env.SOCIAL_TEST_MIGRATIONS);
});

describe("一对用户至多一个私信会话（ADR-0252 §21，SIGLA-2287 起在 direct_conversations）", () => {
  // 并发建私信用 ON CONFLICT DO NOTHING，不用 INSERT OR IGNORE：后者连 CHECK 违规也静默吞掉（D1 实测）。
  const insertDm = (lo: string, hi: string) =>
    run(
      "INSERT INTO direct_conversations (conversation_id, user_lo, user_hi, created_by, created_at) VALUES (?, ?, ?, 'u', ?) ON CONFLICT (user_lo, user_hi) DO NOTHING",
      id("dm"),
      lo,
      hi,
      AT,
    );

  it("同一对用户第二次写入不产生新会话", async () => {
    const first = await insertDm("alice", "bob");
    const second = await insertDm("alice", "bob");
    expect([first.meta.changes, second.meta.changes]).toEqual([1, 0]);
  });

  it("大者在前的反序、自己对自己写不进来", async () => {
    await expect(insertDm("bob", "alice")).rejects.toThrow(/CHECK/);
    await expect(insertDm("alice", "alice")).rejects.toThrow(/CHECK/);
  });
});

describe("群只留投影（ADR-0279 §4，SIGLA-2289）", () => {
  const insertDirectory = (values: {
    origin?: string;
    visibility?: string;
    ownerId?: string | null;
    memberCount?: number;
  }) =>
    run(
      "INSERT INTO group_directory (group_id, name, origin, visibility, owner_id, member_count, created_at, last_active_at, version) VALUES (?, 'Alpha', ?, ?, ?, ?, ?, ?, 1)",
      id("group"),
      values.origin ?? "user",
      values.visibility ?? "public",
      values.ownerId === undefined ? "owner-1" : values.ownerId,
      values.memberCount ?? 1,
      AT,
      AT,
    );

  it("ADR-0235 的群表与群频道表已删除", async () => {
    const tables = await db()
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('groups','group_members','group_bans','group_invites','group_join_requests','group_audit_events','channels','channel_members')",
      )
      .all<{ name: string }>();
    expect(tables.results).toEqual([]);
  });

  it("自建群必须有 owner、自动群不能有；自动群恒公开；成员数不能为负", async () => {
    await expect(insertDirectory({})).resolves.toBeDefined();
    await expect(insertDirectory({ ownerId: null })).rejects.toThrow(/CHECK/);
    await expect(insertDirectory({ origin: "asset", ownerId: null })).resolves.toBeDefined();
    await expect(insertDirectory({ origin: "asset" })).rejects.toThrow(/CHECK/);
    await expect(
      insertDirectory({ origin: "outcome", ownerId: null, visibility: "private" }),
    ).rejects.toThrow(/CHECK/);
    await expect(insertDirectory({ memberCount: -1 })).rejects.toThrow(/CHECK/);
  });

  it("成员关系只认四级角色，一人一群一行", async () => {
    const insert = (role: string) =>
      run(
        "INSERT INTO group_memberships (user_id, group_id, role, joined_at, version) VALUES ('u', 'g', ?, ?, 1)",
        role,
        AT,
      );
    await expect(insert("moderator")).resolves.toBeDefined();
    await expect(insert("member")).rejects.toThrow(/UNIQUE/);
    await expect(
      run(
        "INSERT INTO group_memberships (user_id, group_id, role, joined_at, version) VALUES ('v', 'g', 'superadmin', ?, 1)",
        AT,
      ),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("不能自关注 / 自屏蔽；有屏蔽不能关注", () => {
  it("自关注、自屏蔽被拒", async () => {
    await expect(
      run(
        "INSERT INTO user_follows (follower_id, followee_id, created_at) VALUES ('a', 'a', ?)",
        AT,
      ),
    ).rejects.toThrow(/CHECK/);
    await expect(
      run("INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES ('a', 'a', ?)", AT),
    ).rejects.toThrow(/CHECK/);
  });

  it("任一方向有屏蔽，关注被拒且整批回滚", async () => {
    await run(
      "INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES ('blocker', 'target', ?)",
      AT,
    );
    for (const [follower, followee] of [
      ["blocker", "target"],
      ["target", "blocker"],
    ] as const) {
      await expect(
        db().batch([
          db()
            .prepare(
              "INSERT INTO user_social_counters (user_id, following_count) VALUES (?, 1) ON CONFLICT (user_id) DO UPDATE SET following_count = following_count + 1",
            )
            .bind(follower),
          db()
            .prepare(
              "INSERT INTO user_follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)",
            )
            .bind(follower, followee, AT),
        ]),
      ).rejects.toThrow(/blocked/);
    }
    const counters = await db()
      .prepare(
        "SELECT COUNT(*) AS n FROM user_social_counters WHERE user_id IN ('blocker','target')",
      )
      .first<{ n: number }>();
    expect(counters?.n).toBe(0);
  });
});

describe("计数列 ≥ 0", () => {
  it.each([
    ["user_social_counters", "followers_count", "user_id", "counter-user"],
    ["user_social_counters", "following_count", "user_id", "counter-user"],
    ["user_social_counters", "groups_owned_count", "user_id", "counter-user"],
  ])("%s.%s 不能减到负数", async (table, column, key, value) => {
    await run(`INSERT OR IGNORE INTO ${table} (${key}) VALUES (?)`, value);
    await expect(
      run(`UPDATE ${table} SET ${column} = ${column} - 1 WHERE ${key} = ?`, value),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("content_reports 的 target 列与 target_kind 一致", () => {
  const report = (
    kind: string,
    target: {
      user?: string;
      group?: string;
      channel?: string;
      messageId?: string;
      evidence?: string;
    },
  ) =>
    run(
      "INSERT INTO content_reports (report_id, reporter_id, target_kind, target_user_id, target_group_id, target_channel_id, target_message_id, evidence_json, reason, created_at) VALUES (?, 'reporter', ?, ?, ?, ?, ?, ?, 'spam', ?)",
      id("report"),
      kind,
      target.user ?? null,
      target.group ?? null,
      target.channel ?? null,
      target.messageId ?? null,
      target.evidence ?? null,
      AT,
    );

  it("每种 target_kind 只认自己的 target 列", async () => {
    const placeholder = "01KS1G1A0000000000000000AA";
    await expect(report("user", { user: "u" })).resolves.toBeDefined();
    await expect(report("group", { group: "g" })).resolves.toBeDefined();
    // 用户举报可带群上下文（自建群 staff 只看本群），也可不带（私信 / 个人页）。
    await expect(report("user", { user: "u2", group: "gg" })).resolves.toBeDefined();
    await expect(
      report("dm_message", {
        user: "u",
        channel: "c",
        messageId: placeholder,
        evidence: "{}",
      }),
    ).resolves.toBeDefined();
    await expect(
      report("group_message", {
        user: "u",
        group: "g2",
        channel: "c2",
        messageId: placeholder,
        evidence: "{}",
      }),
    ).resolves.toBeDefined();
    await expect(report("group", { user: "u" })).rejects.toThrow(/CHECK/);
    await expect(
      report("group_message", { user: "u", group: "g3", channel: "c3", messageId: placeholder }),
    ).rejects.toThrow(/CHECK/);
    await expect(report("dm_message", { channel: "c5", messageId: placeholder })).rejects.toThrow(
      /CHECK/,
    );
    await expect(
      report("dm_message", { channel: "c6", messageId: placeholder, evidence: "{}" }),
    ).rejects.toThrow(/CHECK/);
    await expect(
      report("dm_message", { user: "u", channel: "c7", evidence: "{}" }),
    ).rejects.toThrow(/CHECK/);
  });

  it("同一个人对同一条私信 / 群消息只能举报一次", async () => {
    const dm = () =>
      report("dm_message", {
        user: "u",
        channel: "c-unique",
        messageId: "01KS1G1A0000000000000000AB",
        evidence: "{}",
      });
    await expect(dm()).resolves.toBeDefined();
    await expect(dm()).rejects.toThrow(/UNIQUE/);
    const group = () =>
      report("group_message", {
        user: "u",
        group: "g-unique",
        channel: "c-unique",
        messageId: "01KS1G1A0000000000000000AB",
        evidence: "{}",
      });
    await expect(group()).resolves.toBeDefined();
    await expect(group()).rejects.toThrow(/UNIQUE/);
  });

  it("status 与 resolved_at / resolved_by 一致", async () => {
    await expect(
      run(
        "INSERT INTO content_reports (report_id, reporter_id, target_kind, target_user_id, reason, status, created_at) VALUES (?, 'r', 'user', 'u', 'spam', 'resolved', ?)",
        id("report"),
        AT,
      ),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("活动通知种类走参照表", () => {
  it("种子与 domain 的初始登记一致", async () => {
    const kinds = await db()
      .prepare("SELECT kind FROM social_notification_kinds ORDER BY kind")
      .all<{ kind: string }>();
    expect(kinds.results.map((row) => row.kind)).toEqual([...SOCIAL_NOTIFICATION_KINDS].sort());
  });

  it("未登记的种类被外键拒绝", async () => {
    const insert = (kind: string) =>
      run(
        "INSERT INTO social_notifications (user_id, notification_id, kind, created_at) VALUES ('u', ?, ?, ?)",
        id("notification"),
        kind,
        AT,
      );
    await expect(insert("follow")).resolves.toBeDefined();
    await expect(insert("not_registered")).rejects.toThrow(/FOREIGN KEY/);
  });
});
