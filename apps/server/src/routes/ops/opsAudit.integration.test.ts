/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营台审计 / 访问日志照稿还原（SIGLA-2347，ADR-0283 §7）：时间窗筛选；目标填群键时并入该键下各群的群治理审计
// （活着的群读群 DO，已删除的读墓碑），按人筛选同时作用于两种来源、合并后按同一游标翻页；访问日志「About」现查。
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetGroupMarketUniverseCache } from "../social/groupMarketUniverse";
import {
  createGroup,
  groupUser,
  joinGroup,
  resetGroups,
  resetSocial,
  social,
} from "../social/testing/groupTestKit";
import { clock, resetUsers } from "../users/testing/pairingTestKit";
import { ops, seedOperator, setupOps, teardownOps } from "./testing/opsTestKit";

const TIMEOUT_MS = 30_000;

const HL_INFO: Record<string, unknown> = {
  perpDexs: [null],
  allPerpMetas: [
    {
      universe: [{ name: "BTC", szDecimals: 2, maxLeverage: 10, marginTableId: 10 }],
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

interface AuditItem {
  source: "ops" | "group";
  auditId: string;
  action: string;
  operatorId: string | null;
  createdAt: string;
  groupId?: string;
  groupDeleted?: boolean;
  messageSnapshotJson?: unknown;
}

interface AuditPage {
  items: AuditItem[];
  nextBefore: string | null;
  group: { groupKey: string; groupId: string | null; groups: number } | null;
}

const BTC = encodeURIComponent("asset:BTC");

describe("审计：时间窗与按群键并入群治理审计", () => {
  it(
    "群键筛选并入活群 DO 与墓碑里的群治理审计（审核员可看），按人筛两源都生效，合并后翻页不丢不重",
    async () => {
      mockHyperliquid();
      const lead = await seedOperator("lead");
      const other = await seedOperator("lead");
      const reviewer = await seedOperator("reviewer");

      // 在虚群上摘官方 → 落地 asset:BTC，群 DO 记 group_flag，ops_audit 记 group.label.remove（目标 = 群 ID）。
      const landed = await ops(`/group-keys/${BTC}/flags`, lead, {
        method: "PUT",
        body: { label: "official", on: false, note: "not ours" },
      });
      expect(landed.status).toBe(200);
      const { groupId } = await landed.json<{ groupId: string }>();
      clock.advance(1000);
      expect(
        (
          await ops(`/groups/${groupId}/flags`, other, {
            method: "PUT",
            body: {
              label: "scam",
              on: true,
              reason: "scam",
              note: "drainer bots",
            },
          })
        ).status,
      ).toBe(200);

      // 同一群键之前被删除过的一个群：审计只在墓碑里。
      const buriedAt = new Date(clock.now() - 86_400_000).toISOString();
      await env.SOCIAL_DB.prepare(
        `INSERT INTO group_tombstones(group_id,name,origin,visibility,group_key,created_at,deleted_at,deleted_reason,audit_json)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
        .bind(
          "grp_01JOLDBTCGROUP0000000000",
          "BTC",
          "asset",
          "public",
          "asset:BTC",
          buriedAt,
          buriedAt,
          "retention",
          JSON.stringify([
            {
              auditId: "old-audit-1",
              action: "slow_mode",
              actorId: lead.operatorId,
              actorKind: "operator",
              actorRole: null,
              operatorId: lead.operatorId,
              via: "console",
              targetUserId: null,
              channelId: null,
              seq: null,
              messageId: null,
              reason: "other",
              detail: "listing spike",
              expiresAt: null,
              messageSnapshotJson: '{"text":"secret"}',
              change: null,
              createdAt: buriedAt,
            },
          ]),
        )
        .run();

      const all = await ops(`/audit?targetId=${BTC}`, reviewer);
      expect(all.status).toBe(200);
      const page = await all.json<AuditPage>();
      expect(page.group).toEqual({ groupKey: "asset:BTC", groupId, groups: 2 });
      const sources = page.items.map((item) => [item.source, item.action]);
      expect(sources).toEqual([
        ["ops", "group.label.add"],
        ["group", "group_flag"],
        ["ops", "group.label.remove"],
        ["group", "group_flag"],
        ["group", "slow_mode"],
      ]);
      expect(page.items.at(-1)).toMatchObject({ groupDeleted: true });
      // 消息快照（个人数据正文）不进审计页。
      expect(page.items.some((item) => "messageSnapshotJson" in item)).toBe(false);

      // 按人：两种来源同时筛。
      const byLead = await (
        await ops(`/audit?targetId=${BTC}&operatorId=${lead.operatorId}`, reviewer)
      ).json<AuditPage>();
      expect(byLead.items.map((item) => item.operatorId)).toEqual([
        lead.operatorId,
        lead.operatorId,
        lead.operatorId,
      ]);

      // 合并翻页：每页 2 条，三页拼起来与一次取全一致。
      const seen: string[] = [];
      let before: string | null = null;
      do {
        const query: string = `/audit?targetId=${BTC}&limit=2${before === null ? "" : `&before=${encodeURIComponent(before)}`}`;
        const next: AuditPage = await (await ops(query, reviewer)).json<AuditPage>();
        seen.push(...next.items.map((item) => item.auditId));
        before = next.nextBefore;
      } while (before !== null);
      expect(seen).toEqual(page.items.map((item) => item.auditId));

      // 时间窗：只要最近 1 小时 → 墓碑里一天前的那条不在。
      const since = new Date(clock.now() - 3_600_000).toISOString();
      const recent = await (
        await ops(`/audit?targetId=${BTC}&since=${encodeURIComponent(since)}`, reviewer)
      ).json<AuditPage>();
      expect(recent.items).toHaveLength(4);
      const until = new Date(clock.now() - 3_600_000).toISOString();
      const older = await (
        await ops(`/audit?targetId=${BTC}&until=${encodeURIComponent(until)}`, reviewer)
      ).json<AuditPage>();
      expect(older.items.map((item) => item.action)).toEqual(["slow_mode"]);
    },
    TIMEOUT_MS,
  );

  it(
    "非群键目标：按用户名换成 userId 命中，按请求 ID 命中；since 之后才写的才出现",
    async () => {
      const admin = await seedOperator("access_admin");
      const reviewer = await seedOperator("reviewer");
      const changed = await ops(`/operators/${reviewer.operatorId}`, admin, {
        method: "PATCH",
        body: { role: "lead", note: "Promoted." },
      });
      expect(changed.status).toBe(200);
      const [row] = (
        await env.USER_DB.prepare("SELECT request_id FROM ops_audit").all<{
          request_id: string;
        }>()
      ).results;
      const byRequest = await (
        await ops(`/audit?targetId=${row?.request_id ?? ""}`, reviewer)
      ).json<AuditPage>();
      expect(byRequest.items.map((item) => item.action)).toEqual(["operator.update"]);
      expect(byRequest.group).toBeNull();

      const later = new Date(clock.now() + 1000).toISOString();
      const none = await (
        await ops(`/audit?since=${encodeURIComponent(later)}`, reviewer)
      ).json<AuditPage>();
      expect(none.items).toEqual([]);
      expect((await ops("/audit?since=yesterday", reviewer)).status).toBe(400);
    },
    TIMEOUT_MS,
  );
});

describe("访问日志：About 现查、按对象用户筛", () => {
  it(
    "打开举报详情记一条；About 给出被举报用户；按被举报用户的 ID 能筛到这条",
    async () => {
      const owner = await groupUser();
      const target = await groupUser();
      const reporter = await groupUser();
      const { groupId } = await createGroup(owner);
      for (const user of [target, reporter])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      const filed = await social(
        `/groups/${groupId}/users/${target.userId}/report`,
        "POST",
        { reason: "scam" },
        reporter.token,
      );
      const { reportId } = await filed.json<{ reportId: string }>();
      const reviewer = await seedOperator("reviewer");
      expect((await ops(`/reports/${reportId}`, reviewer)).status).toBe(200);

      const log = await ops("/access-log", reviewer);
      const body = await log.json<{
        items: { resourceId: string; about: unknown }[];
        names: { users: Record<string, unknown> };
      }>();
      expect(body.items).toEqual([
        expect.objectContaining({
          resourceId: reportId,
          about: {
            kind: "report",
            targetKind: "user",
            targetUserId: target.userId,
            targetGroupId: groupId,
            groupOwnerId: owner.userId,
          },
        }),
      ]);
      expect(Object.keys(body.names.users)).toContain(target.userId);

      const bySubject = await (
        await ops(`/access-log?targetId=${target.userId}`, reviewer)
      ).json<{ items: unknown[] }>();
      expect(bySubject.items).toHaveLength(1);
      const byReporter = await (
        await ops(`/access-log?targetId=${reporter.userId}`, reviewer)
      ).json<{ items: unknown[] }>();
      expect(byReporter.items).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
