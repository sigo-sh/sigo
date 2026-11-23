/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营台·群与用户（SIGLA-2313 → 照稿还原 SIGLA-2345，ADR-0282 §7 / ADR-0283 §5 §7 / ADR-0280 §4 §5 / ADR-0279 §4）：
// 群标识互斥与角色边界、取缔只读与撤销、统一生命周期与取缔状态、三种群查法（含虚群）、虚群上动手先落地、
// 删除后墓碑保留审计；社交撤权四档与角色边界、到期自动失效、直接撤权落处置。只从 HTTP 与 D1 可观察面断言。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runUserGroupRetention } from "../../ops/groupRetention";
import { resetGroupMarketUniverseCache } from "../social/groupMarketUniverse";
import {
  createGroup,
  flushGroupProjections,
  groupUser,
  groupView,
  joinGroup,
  resetGroups,
  resetSocial,
  social,
} from "../social/testing/groupTestKit";
import { clock, resetUsers, runtime } from "../users/testing/pairingTestKit";
import { ops, seedOperator, setupOps, teardownOps } from "./testing/opsTestKit";

const TIMEOUT_MS = 30_000;
const DAY = 86_400;

function perp(name: string) {
  return { name, szDecimals: 2, maxLeverage: 10, marginTableId: 10 };
}

const HL_INFO: Record<string, unknown> = {
  perpDexs: [null],
  allPerpMetas: [
    {
      universe: [perp("BTC"), perp("HYPE")],
      marginTables: [],
      collateralToken: 0,
    },
  ],
  spotMeta: { tokens: [], universe: [] },
  outcomeMeta: { outcomes: [], questions: [] },
  outcomeTemplates: [],
  perpCategories: [],
};

/** 在 ops 的 fetch 桩外面再包一层：只回答 HL `/info`，其余（Access certs）走原桩。 */
function mockHyperliquid(): void {
  const inner = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("hyperliquid")) return inner(input, init);
    const { type } = JSON.parse(String(init?.body ?? "{}")) as { type: string };
    if (!(type in HL_INFO)) return Response.json([]);
    return Response.json(HL_INFO[type]);
  });
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  await setupOps();
  resetGroupMarketUniverseCache();
});

afterEach(() => {
  vi.restoreAllMocks();
  teardownOps();
});

interface GroupDetailBody {
  group: {
    lifecycle: string;
    scam: boolean;
    official: boolean;
    takedown: {
      at: string;
      by: string | null;
      reason: string | null;
      deletesAt: string;
    } | null;
    deletedAt: string | null;
    deletedReason: string | null;
  };
  audit: Array<{
    action: string;
    operatorId: string | null;
    via: string | null;
    reason: string;
    detail: string | null;
    change: unknown;
  }>;
}

describe("运营台群标识与取缔", () => {
  it(
    "审核员不能挂标识 / 取缔；主管挂诈骗标识后退出发现与搜索，标识互斥；取缔后只读且下发取缔状态；撤销取缔恢复",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const outsider = await groupUser();
      const { groupId } = await createGroup(owner, "Alpha traders");
      await joinGroup(member, groupId);
      await flushGroupProjections(groupId);

      const reviewer = await seedOperator("reviewer");
      const lead = await seedOperator("lead");

      // 角色边界：审核员不能挂标识、不能取缔。
      expect(
        (
          await ops(`/groups/${groupId}/flags`, reviewer, {
            method: "PUT",
            body: {
              label: "scam",
              on: true,
              reason: "scam",
              note: "fake support",
            },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ops(`/groups/${groupId}/ban`, reviewer, {
            method: "POST",
            body: { reason: "scam", note: "takedown" },
          })
        ).status,
      ).toBe(403);

      // 处置类标识必选原因类别；任何写动作都必填备注。
      expect(
        (
          await ops(`/groups/${groupId}/flags`, lead, {
            method: "PUT",
            body: { label: "scam", on: true, note: "fake support" },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await ops(`/groups/${groupId}/flags`, lead, {
            method: "PUT",
            body: { label: "scam", on: true, reason: "scam" },
          })
        ).status,
      ).toBe(400);

      // 主管挂诈骗标识：群视图带标识，公开发现与搜索里消失；群审计落到人，带改了哪个标识与备注。
      expect(
        (
          await ops(`/groups/${groupId}/flags`, lead, {
            method: "PUT",
            body: {
              label: "scam",
              on: true,
              reason: "scam",
              note: "fake support",
            },
          })
        ).status,
      ).toBe(200);
      await flushGroupProjections(groupId);
      expect((await groupView(owner, groupId)).scam).toBe(true);
      const search = await social("/groups/search?q=alpha", "GET", undefined, outsider.token);
      expect((await search.json<{ items: Array<{ groupId: string }> }>()).items).toEqual([]);

      const detail = await ops(`/groups/${groupId}`, lead);
      expect(detail.status).toBe(200);
      const detailBody = await detail.json<GroupDetailBody>();
      expect(detailBody.group).toMatchObject({
        scam: true,
        lifecycle: "active",
        takedown: null,
      });
      expect(detailBody.audit[0]).toMatchObject({
        action: "group_flag",
        operatorId: lead.operatorId,
        via: "console",
        reason: "scam",
        detail: "fake support",
        change: { kind: "label", label: "scam", on: true },
      });

      // 标识互斥：官方 × 诈骗、诈骗 × 冒充都不能同时挂。
      expect(
        (
          await ops(`/groups/${groupId}/flags`, lead, {
            method: "PUT",
            body: { label: "official", on: true, note: "verified" },
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await ops(`/groups/${groupId}/flags`, lead, {
            method: "PUT",
            body: {
              label: "impersonation",
              on: true,
              reason: "impersonation",
              note: "x",
            },
          })
        ).status,
      ).toBe(409);

      // 摘掉诈骗后重新可被发现（搜索命中）。
      expect(
        (
          await ops(`/groups/${groupId}/flags`, lead, {
            method: "PUT",
            body: { label: "scam", on: false, note: "false alarm" },
          })
        ).status,
      ).toBe(200);
      await flushGroupProjections(groupId);
      const visible = await social("/groups/search?q=alpha", "GET", undefined, outsider.token);
      expect((await visible.json<{ items: unknown[] }>()).items).toHaveLength(1);

      // 取缔：归档只读、退出发现，加入被拒；详情下发 archived + 取缔时间 / 执行人 / 30 天后删除。
      expect(
        (
          await ops(`/groups/${groupId}/ban`, lead, {
            method: "POST",
            body: { reason: "scam", note: "paid VIP room" },
          })
        ).status,
      ).toBe(200);
      await flushGroupProjections(groupId);
      expect((await groupView(owner, groupId)).archived).toBe(true);
      const channelId = (await groupView(member, groupId)).channels[0]?.channelId ?? "";
      const submissions = await runInDurableObject(
        env.SOCIAL_GROUP.getByName(groupId),
        (instance) =>
          (
            instance as unknown as {
              submitBatch(
                submissions: readonly unknown[],
              ): Promise<ReadonlyArray<{ readonly ok: boolean; readonly error?: string }>>;
            }
          ).submitBatch([
            {
              method: "send",
              senderId: member.userId,
              clientMessageId: "01JZ0000000000000000000001",
              channelId,
              body: "still here?",
            },
          ]),
      );
      expect(submissions[0]).toMatchObject({
        ok: false,
        error: "GROUP_ARCHIVED",
      });
      expect((await joinGroup(outsider, groupId)).status).toBe(409);
      const banned = await (await ops(`/groups/${groupId}`, lead)).json<GroupDetailBody>();
      expect(banned.group.lifecycle).toBe("archived");
      expect(banned.group.takedown).toMatchObject({
        by: lead.operatorId,
        reason: "scam",
      });
      const takedown = banned.group.takedown!;
      expect(Date.parse(takedown.deletesAt) - Date.parse(takedown.at)).toBe(30 * DAY * 1000);

      // 撤销取缔只要备注。
      expect(
        (
          await ops(`/groups/${groupId}/ban`, lead, {
            method: "DELETE",
            body: {},
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await ops(`/groups/${groupId}/ban`, lead, {
            method: "DELETE",
            body: { note: "appeal ok" },
          })
        ).status,
      ).toBe(200);
      await flushGroupProjections(groupId);
      expect((await groupView(owner, groupId)).archived).toBe(false);
      expect((await joinGroup(outsider, groupId)).status).toBe(200);
      const undone = await (await ops(`/groups/${groupId}`, lead)).json<GroupDetailBody>();
      expect(undone.group).toMatchObject({
        lifecycle: "active",
        takedown: null,
      });
    },
    TIMEOUT_MS,
  );

  it(
    "群 ID 查法命中自建群；取缔满 30 天删除后留墓碑：按 ID 仍查得到（deleted），详情只读并保留审计",
    async () => {
      const owner = await groupUser();
      const lead = await seedOperator("lead");
      const { groupId } = await createGroup(owner, "Free Signals VIP");
      await flushGroupProjections(groupId);

      const byId = await ops(`/groups?by=id&q=${groupId}`, lead);
      expect(byId.status).toBe(200);
      expect((await byId.json<{ groups: unknown[] }>()).groups).toEqual([
        expect.objectContaining({
          groupId,
          lifecycle: "active",
          takenDown: false,
          groupKey: null,
        }),
      ]);

      expect(
        (
          await ops(`/groups/${groupId}/ban`, lead, {
            method: "POST",
            body: { reason: "scam", note: "lost deposits" },
          })
        ).status,
      ).toBe(200);
      await flushGroupProjections(groupId);

      await runUserGroupRetention(runtime, clock.now() + 31 * DAY * 1000);
      expect(
        await env.SOCIAL_DB.prepare("SELECT COUNT(*) AS n FROM group_directory WHERE group_id = ?")
          .bind(groupId)
          .first<{ n: number }>(),
      ).toEqual({ n: 0 });

      const found = await ops(`/groups?by=id&q=${groupId}`, lead);
      expect((await found.json<{ groups: unknown[] }>()).groups).toEqual([
        expect.objectContaining({
          groupId,
          lifecycle: "deleted",
          takenDown: true,
        }),
      ]);
      const tombstone = await ops(`/groups/${groupId}`, lead);
      expect(tombstone.status).toBe(200);
      const body = await tombstone.json<GroupDetailBody>();
      expect(body.group).toMatchObject({
        lifecycle: "deleted",
        deletedReason: "taken_down",
      });
      expect(body.group.deletedAt).not.toBeNull();
      expect(body.audit).toEqual([
        expect.objectContaining({
          action: "group_ban",
          operatorId: lead.operatorId,
          detail: "lost deposits",
        }),
      ]);
    },
    TIMEOUT_MS,
  );
});

describe("运营台群查询：市场 / 群键 / 虚群", () => {
  it(
    "按币名查到没人加入过的自动群 = 虚群；在虚群上挂标识先落地（不加成员），之后同一市场查到 active 的同一群",
    async () => {
      mockHyperliquid();
      const lead = await seedOperator("lead");

      const virtual = await ops("/groups?by=market&q=btc", lead);
      expect(virtual.status).toBe(200);
      expect((await virtual.json<{ groups: unknown[] }>()).groups).toEqual([
        expect.objectContaining({
          groupId: null,
          groupKey: "asset:BTC",
          lifecycle: "virtual",
          origin: "asset",
          matchedMarkets: [{ ref: "perp:BTC", label: "BTC perp" }],
        }),
      ]);
      const byKey = await ops(`/groups?by=key&q=${encodeURIComponent("asset:HYPE")}`, lead);
      expect((await byKey.json<{ groups: unknown[] }>()).groups).toEqual([
        expect.objectContaining({
          groupId: null,
          groupKey: "asset:HYPE",
          lifecycle: "virtual",
        }),
      ]);
      const preview = await ops(`/group-keys/${encodeURIComponent("asset:BTC")}`, lead);
      expect(await preview.json()).toMatchObject({
        groupId: null,
        virtual: { groupKey: "asset:BTC", templateKind: "asset" },
      });

      // 自动群默认挂官方（ADR-0280 §6），与诈骗互斥：先在虚群上摘官方（这一步落地），再挂诈骗。
      const unofficial = await ops(`/group-keys/${encodeURIComponent("asset:BTC")}/flags`, lead, {
        method: "PUT",
        body: { label: "official", on: false, note: "not ours" },
      });
      expect(unofficial.status).toBe(200);
      const { groupId } = await unofficial.json<{ groupId: string; official: boolean }>();
      const labeled = await ops(`/groups/${groupId}/flags`, lead, {
        method: "PUT",
        body: { label: "scam", on: true, reason: "scam", note: "drainer bots" },
      });
      expect(labeled.status).toBe(200);
      await flushGroupProjections(groupId);

      const landed = await ops("/groups?by=market&q=perp:BTC", lead);
      expect((await landed.json<{ groups: unknown[] }>()).groups).toEqual([
        expect.objectContaining({
          groupId,
          lifecycle: "active",
          scam: true,
          memberCount: 0,
        }),
      ]);
      const detail = await (
        await ops(`/groups/${groupId}`, lead)
      ).json<{
        group: { memberCount: number; templateKind: string };
        bindings: Array<{ marketRef: string; tradable: boolean | null }>;
      }>();
      expect(detail.group).toMatchObject({
        memberCount: 0,
        templateKind: "asset",
      });
      expect(detail.bindings).toEqual([
        expect.objectContaining({ marketRef: "perp:BTC", tradable: true }),
      ]);
      expect(
        await (await ops(`/group-keys/${encodeURIComponent("asset:BTC")}`, lead)).json(),
      ).toEqual({ groupId, virtual: null });

      // 不可交易 / 不存在的市场没有群。
      const none = await ops("/groups?by=market&q=NOPE", lead);
      expect((await none.json<{ groups: unknown[] }>()).groups).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe("运营台社交撤权", () => {
  it(
    "审核员只能 1 / 7 / 30 天、不能解除；主管可无期限与解除；直接撤权落处置，详情给出谁、为什么、到何时",
    async () => {
      const target = await groupUser();
      const reviewer = await seedOperator("reviewer");
      const lead = await seedOperator("lead");

      // 审核员无期限撤权 / 解除都 403；1 天撤权允许；原因类别与备注必填。
      expect(
        (
          await ops(`/users/${target.userId}/dm-suspension`, reviewer, {
            method: "PUT",
            body: { suspended: true, reason: "scam", note: "airdrop scam" },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ops(`/users/${target.userId}/dm-suspension`, reviewer, {
            method: "PUT",
            body: { suspended: true, reason: "scam", durationSeconds: DAY },
          })
        ).status,
      ).toBe(400);
      const timed = await ops(`/users/${target.userId}/dm-suspension`, reviewer, {
        method: "PUT",
        body: {
          suspended: true,
          reason: "scam",
          note: "airdrop scam",
          durationSeconds: DAY,
        },
      });
      expect(timed.status).toBe(200);
      // 撤权中不改期限：再撤一次 409。
      expect(
        (
          await ops(`/users/${target.userId}/dm-suspension`, reviewer, {
            method: "PUT",
            body: {
              suspended: true,
              reason: "scam",
              note: "again",
              durationSeconds: 7 * DAY,
            },
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await ops(`/users/${target.userId}/dm-suspension`, reviewer, {
            method: "PUT",
            body: { suspended: false, note: "appeal" },
          })
        ).status,
      ).toBe(403);

      const detail = await ops(`/users/${target.userId}`, reviewer);
      expect(detail.status).toBe(200);
      const body = await detail.json<{
        user: { username: string; walletAddress: string };
        suspension: {
          active: boolean;
          until: string | null;
          by: string | null;
          reason: string | null;
          note: string | null;
        };
        dispositions: Array<{
          kind: string;
          actorId: string;
          revokedAt: string | null;
        }>;
        names: { operators: Record<string, string> };
      }>();
      expect(body.user).toMatchObject({
        username: target.username,
        walletAddress: target.walletAddress,
      });
      expect(body.suspension).toMatchObject({
        active: true,
        by: reviewer.operatorId,
        reason: "scam",
        note: "airdrop scam",
      });
      expect(Date.parse(body.suspension.until ?? "") - clock.now()).toBe(DAY * 1000);
      expect(body.dispositions[0]).toMatchObject({
        kind: "social_suspend",
        actorId: reviewer.operatorId,
        revokedAt: null,
      });
      expect(body.names.operators[reviewer.operatorId]).toBeDefined();

      // 主管解除（处置标为已撤销）后再无期限撤权。
      expect(
        (
          await ops(`/users/${target.userId}/dm-suspension`, lead, {
            method: "PUT",
            body: { suspended: false, note: "appeal accepted" },
          })
        ).status,
      ).toBe(200);
      const lifted = await (
        await ops(`/users/${target.userId}`, lead)
      ).json<{
        suspension: { active: boolean };
        dispositions: Array<{
          revokedAt: string | null;
          revokedBy: string | null;
        }>;
      }>();
      expect(lifted.suspension.active).toBe(false);
      expect(lifted.dispositions[0]).toMatchObject({
        revokedBy: lead.operatorId,
      });
      expect(
        (
          await ops(`/users/${target.userId}/dm-suspension`, lead, {
            method: "PUT",
            body: { suspended: true, reason: "scam", note: "third strike" },
          })
        ).status,
      ).toBe(200);
      expect(
        await env.SOCIAL_DB.prepare(
          "SELECT social_suspended_until FROM social_settings WHERE user_id = ?",
        )
          .bind(target.userId)
          .first<{ social_suspended_until: string | null }>(),
      ).toMatchObject({ social_suspended_until: null });

      const audit = await ops(`/audit?targetId=${target.userId}`, lead);
      const { items } = await audit.json<{
        items: Array<{ action: string }>;
      }>();
      expect(items.map((item) => item.action)).toEqual(
        expect.arrayContaining(["social.suspend", "social.unsuspend"]),
      );

      // 用户查询：用户名（可带 @）/ userId / 地址精确匹配；前缀不命中。
      for (const q of [`@${target.username}`, target.userId, target.walletAddress]) {
        const found = await ops(`/users?q=${encodeURIComponent(q)}`, lead);
        expect(found.status).toBe(200);
        expect(
          (await found.json<{ users: Array<{ userId: string }> }>()).users.map(
            (user) => user.userId,
          ),
        ).toEqual([target.userId]);
      }
      const prefix = await ops(`/users?q=${encodeURIComponent(target.username.slice(0, 5))}`, lead);
      expect((await prefix.json<{ users: unknown[] }>()).users).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    "带到期的撤权到期即失效：权威（SOCIAL_DB）按时刻判，会话 / 群镜像到期即恢复可写",
    async () => {
      const target = await groupUser();
      const owner = await groupUser();
      const reviewer = await seedOperator("reviewer");
      const { groupId } = await createGroup(owner, "Expiry room");
      await joinGroup(target, groupId);
      await flushGroupProjections(groupId);

      const suspended = await ops(`/users/${target.userId}/dm-suspension`, reviewer, {
        method: "PUT",
        body: {
          suspended: true,
          reason: "spam",
          note: "flood",
          durationSeconds: DAY,
        },
      });
      expect(suspended.status).toBe(200);
      const { until } = await suspended.json<{ until: string }>();
      // 群镜像带上了到期（群 DO 成员行），撤权中加入新群被拒。
      const mirror = await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_, state) =>
        state.storage.sql
          .exec<{
            social_suspended: number;
            social_suspended_until: string | null;
          }>(
            "SELECT social_suspended, social_suspended_until FROM group_members WHERE user_id = ?",
            target.userId,
          )
          .one(),
      );
      expect(mirror).toEqual({
        social_suspended: 1,
        social_suspended_until: until,
      });
      const other = await createGroup(owner, "Second room");
      expect((await joinGroup(target, other.groupId)).status).toBe(403);
      expect(
        (
          await (
            await ops(`/users/${target.userId}`, reviewer)
          ).json<{ suspension: { active: boolean } }>()
        ).suspension.active,
      ).toBe(true);

      // 让到期时刻落到过去（等价于时间走过到期；不推时钟，免得会话令牌一起过期）：
      // 权威按时刻判为未撤权、加入新群放行；群镜像到期即可发言。不需要任何作业去清 `suspended_at`。
      const past = new Date(clock.now() - 1_000).toISOString();
      await env.SOCIAL_DB.prepare(
        "UPDATE social_settings SET social_suspended_until = ? WHERE user_id = ?",
      )
        .bind(past, target.userId)
        .run();
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_, state) => {
        state.storage.sql.exec(
          "UPDATE group_members SET social_suspended_until = ? WHERE user_id = ?",
          past,
          target.userId,
        );
      });
      expect(
        (
          await (
            await ops(`/users/${target.userId}`, reviewer)
          ).json<{ suspension: { active: boolean } }>()
        ).suspension.active,
      ).toBe(false);
      expect((await joinGroup(target, other.groupId)).status).toBe(200);
      const channelId = (await groupView(target, groupId)).channels[0]?.channelId ?? "";
      const sent = await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (instance) =>
        (
          instance as unknown as {
            submitBatch(
              submissions: readonly unknown[],
            ): Promise<ReadonlyArray<{ readonly ok: boolean; readonly error?: string }>>;
          }
        ).submitBatch([
          {
            method: "send",
            senderId: target.userId,
            clientMessageId: "01JZ0000000000000000000002",
            channelId,
            body: "back again",
          },
        ]),
      );
      expect(sent[0]).toMatchObject({ ok: true });
      // 到期后可以重新撤权（换新的起点与期限）。
      expect(
        (
          await ops(`/users/${target.userId}/dm-suspension`, reviewer, {
            method: "PUT",
            body: {
              suspended: true,
              reason: "spam",
              note: "again",
              durationSeconds: 7 * DAY,
            },
          })
        ).status,
      ).toBe(200);
    },
    TIMEOUT_MS,
  );
});
