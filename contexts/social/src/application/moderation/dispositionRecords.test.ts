import { beforeEach, describe, expect, it } from "vitest";

import { dispositionOf, type ContentDisposition } from "../../domain/reports/dispositions";
import {
  createDispositionRecords,
  type DispositionInput,
  type DispositionRecordsService,
} from "./dispositionRecords";

const NOW = "2026-11-17T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);

let rows: Map<string, ContentDisposition>;
let origins: Map<string, string>;
let insertFails: boolean;
let logs: { event: string; fields: Record<string, unknown> }[];
let lifted: string[];
let released: string[];
let reversed: { groupId: string; input: Record<string, unknown> }[];
let records: DispositionRecordsService;

const BASE: DispositionInput = {
  reportId: null,
  source: "group_staff",
  reviewScope: "group",
  kind: "member_ban",
  targetUserId: "bob",
  targetGroupId: "g_1",
  targetChannelId: null,
  targetSeq: null,
  targetMessageId: null,
  actorId: "alice",
  actorRole: "admin",
  reason: "spam",
  detail: null,
  expiresAt: null,
  evidenceJson: null,
  now: NOW,
};

beforeEach(() => {
  rows = new Map();
  origins = new Map([
    ["g_user", "user"],
    ["g_auto", "asset"],
  ]);
  insertFails = false;
  logs = [];
  lifted = [];
  released = [];
  reversed = [];
  records = createDispositionRecords({
    store: () => ({
      insert(disposition) {
        if (insertFails) return Promise.reject(new Error("d1 down"));
        rows.set(disposition.dispositionId, disposition);
        return Promise.resolve();
      },
      groupOriginOf: (groupId) => Promise.resolve(origins.get(groupId) ?? null),
      activeSocialSuspensionIds: (userId) =>
        Promise.resolve(
          [...rows.values()]
            .filter(
              (row) =>
                row.kind === "social_suspend" &&
                row.targetUserId === userId &&
                row.revokedAt === null,
            )
            .map((row) => row.dispositionId),
        ),
      markRevoked({ dispositionId, revokedBy, falsePositive, now }) {
        const row = rows.get(dispositionId);
        if (row !== undefined)
          rows.set(dispositionId, { ...row, revokedAt: now, revokedBy, falsePositive });
        return Promise.resolve();
      },
    }),
    authorities: {
      liftSocialSuspension(userId) {
        lifted.push(userId);
        return Promise.resolve();
      },
      releaseDirectMessage(conversationId, messageId) {
        released.push(`${conversationId}/${messageId}`);
        return Promise.resolve(true);
      },
      reverseGroupDisposition(groupId, input) {
        reversed.push({ groupId, input });
        return Promise.resolve(true);
      },
    },
    newUlid: () => "01KS1G1A000000000000000001",
    log: (event, fields) => logs.push({ event, fields }),
  });
});

describe("createDispositionRecords：记录", () => {
  it("落一条可申诉的处置；没给 ID 就现生成", async () => {
    const disposition = await records.record(BASE);
    expect(disposition).toEqual(
      dispositionOf({ ...BASE, dispositionId: "01KS1G1A000000000000000001" }),
    );
    expect(disposition).toMatchObject({ appealable: true, revokedAt: null, createdAt: NOW });
    expect(rows.get(disposition.dispositionId)).toEqual(disposition);
    expect((await records.record({ ...BASE, dispositionId: "n_1" })).dispositionId).toBe("n_1");
  });

  it("写失败不上抛：记日志，照样回处置（原动作不回滚）", async () => {
    insertFails = true;
    const disposition = await records.record(BASE);
    expect(disposition.dispositionId).toBe("01KS1G1A000000000000000001");
    expect(logs).toEqual([
      {
        event: "content_disposition_write_failed",
        fields: { dispositionId: disposition.dispositionId, error: "d1 down" },
      },
    ]);
  });

  it("复核范围：自建群归本群，自动群 / 目录还没投影的归运营", async () => {
    expect(await records.reviewScopeOf("g_user")).toBe("group");
    expect(await records.reviewScopeOf("g_auto")).toBe("ops");
    expect(await records.reviewScopeOf("g_unknown")).toBe("ops");
  });
});

describe("createDispositionRecords：运营直接解除社交撤权", () => {
  it("只关该用户仍生效的 social_suspend（非误判）；别人的、其他种类的、已撤销的不动", async () => {
    const suspend = { ...BASE, kind: "social_suspend" as const, targetGroupId: null };
    await records.record({ ...suspend, dispositionId: "s_bob" });
    await records.record({ ...suspend, dispositionId: "s_bob_old" });
    await records.record({ ...suspend, dispositionId: "s_carol", targetUserId: "carol" });
    await records.record({ ...BASE, dispositionId: "ban_bob" });
    await records.closeSocialSuspensions("bob", "op_1", NOW);
    expect(rows.get("s_bob")).toMatchObject({
      revokedAt: NOW,
      revokedBy: "op_1",
      falsePositive: false,
    });
    expect(rows.get("s_bob_old")).toMatchObject({ revokedAt: NOW });
    expect(rows.get("s_carol")?.revokedAt).toBeNull();
    expect(rows.get("ban_bob")?.revokedAt).toBeNull();
    expect(await records.closeSocialSuspensions("bob", "op_2", NOW)).toBe(0);
  });
});

describe("createDispositionRecords：撤销", () => {
  const disposition = (overrides: Partial<DispositionInput>) =>
    dispositionOf({ ...BASE, dispositionId: "d_1", ...overrides });

  it("社交撤权 → 解除撤权通路；没有目标用户 ⇒ false", async () => {
    expect(
      await records.revoke(
        disposition({ kind: "social_suspend", targetGroupId: null }),
        { kind: "operator", id: "op_1" },
        NOW_MS,
      ),
    ).toBe(true);
    expect(lifted).toEqual(["bob"]);
    expect(
      await records.revoke(
        disposition({ kind: "social_suspend", targetUserId: null }),
        { kind: "operator", id: "op_1" },
        NOW_MS,
      ),
    ).toBe(false);
  });

  it("私信消息删除 → 会话 DO 改回可见；缺坐标 ⇒ false", async () => {
    const dm = { kind: "message_remove", targetGroupId: null } as const;
    expect(
      await records.revoke(
        disposition({ ...dm, targetChannelId: "c_1", targetMessageId: "m_1" }),
        { kind: "operator", id: "op_1" },
        NOW_MS,
      ),
    ).toBe(true);
    expect(released).toEqual(["c_1/m_1"]);
    expect(await records.revoke(disposition(dm), { kind: "operator", id: "op_1" }, NOW_MS)).toBe(
      false,
    );
  });

  it("群内处置 → 群 DO 回滚，按撤销人身份带 operatorId / userId；非群处置原因归 other", async () => {
    await records.revoke(disposition({}), { kind: "group_member", id: "carol" }, NOW_MS);
    await records.revoke(
      disposition({ reason: "social_suspension" }),
      { kind: "operator", id: "op_1" },
      NOW_MS,
    );
    expect(reversed).toEqual([
      {
        groupId: "g_1",
        input: {
          kind: "member_ban",
          targetUserId: "bob",
          channelId: null,
          seq: null,
          reason: "spam",
          now: NOW,
          userId: "carol",
        },
      },
      {
        groupId: "g_1",
        input: expect.objectContaining({ reason: "other", operatorId: "op_1" }),
      },
    ]);
  });

  it("没有群也不是私信 / 撤权的处置 ⇒ false，不碰任何权威", async () => {
    expect(
      await records.revoke(
        disposition({ kind: "member_kick", targetGroupId: null }),
        { kind: "operator", id: "op_1" },
        NOW_MS,
      ),
    ).toBe(false);
    expect([...lifted, ...released, ...reversed]).toEqual([]);
  });
});
