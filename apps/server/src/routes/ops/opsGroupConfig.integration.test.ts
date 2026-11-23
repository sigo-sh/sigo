/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营台自动群配置（SIGLA-2314 / 2346，ADR-0280 §1–§6、ADR-0282 §2）在真 workerd 里：按群键合并（改绑 + 归档 + 跳转）、
// 虚群绑定直写不落地、跨来源与群键占用拒绝；模板改版本立即生效、单群覆盖逐字段且投影到 D1（Overridden in）、
// 版本历史带原因；平台词条三种类型、正则样例与嵌套重复拒绝；官方群带简介 / 可见性 / 初始频道落库。
// 只从 HTTP 与 D1 可观察面断言。
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GroupView, MarketGroupResponse } from "@sigla/social/server";

import { resetGroupMarketUniverseCache } from "../social/groupMarketUniverse";
import { marketGroupPreviewCacheKey } from "../social/marketGroupRoutes";
import {
  flushGroupProjections,
  groupUser,
  groupView,
  joinGroup,
  resetGroups,
  resetSocial,
  social,
} from "../social/testing/groupTestKit";
import { clock, resetUsers } from "../users/testing/pairingTestKit";
import { ops, seedOperator, setupOps, teardownOps, type TestOperator } from "./testing/opsTestKit";

const TIMEOUT_MS = 30_000;

function perp(name: string) {
  return { name, szDecimals: 2, maxLeverage: 10, marginTableId: 10 };
}

const HL_INFO: Record<string, unknown> = {
  perpDexs: [null],
  allPerpMetas: [{ universe: [perp("BTC"), perp("HYPE")], marginTables: [], collateralToken: 0 }],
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
    if (!(type in HL_INFO)) return new Response("unknown type", { status: 422 });
    return Response.json(HL_INFO[type]);
  });
}

const PREVIEW_MARKETS = ["perp:BTC", "perp:HYPE"];

async function clearPreviewCache(): Promise<void> {
  const cache = (globalThis as { caches?: { default?: { delete(key: string): Promise<boolean> } } })
    .caches?.default;
  if (cache === undefined) return;
  for (let step = 0; step <= 10; step += 1)
    for (const market of PREVIEW_MARKETS)
      await cache.delete(marketGroupPreviewCacheKey(market, clock.now() + step * 5_001));
}

async function joinMarket(token: string, market: string): Promise<string> {
  const response = await social(
    `/market-groups/${encodeURIComponent(market)}/join`,
    "POST",
    undefined,
    token,
  );
  expect(response.status).toBe(200);
  const body = await response.json<{ groupId: string }>();
  return body.groupId;
}

async function marketGroup(market: string): Promise<MarketGroupResponse> {
  const response = await social(`/market-groups/${encodeURIComponent(market)}`, "GET");
  expect(response.status).toBe(200);
  return response.json<MarketGroupResponse>();
}

function saveTemplate(lead: TestOperator, body: unknown) {
  return ops("/group-config/templates/asset", lead, {
    method: "PUT",
    body: { template: body, reason: "tune defaults" },
  });
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  await setupOps();
  mockHyperliquid();
  resetGroupMarketUniverseCache();
  await clearPreviewCache();
});

afterEach(() => {
  vi.restoreAllMocks();
  teardownOps();
});

describe("运营台自动群配置", () => {
  it(
    "按群键合并 A → B：绑定改指、A 归档且群头跳转、B 承接市场；跨来源拒绝",
    async () => {
      const user = await groupUser();
      const lead = await seedOperator("lead");
      const a = await joinMarket(user.token, "perp:BTC");
      const b = await joinMarket(user.token, "perp:HYPE");
      await flushGroupProjections(a);
      await flushGroupProjections(b);

      const crossOrigin = await ops("/group-bindings/merge", lead, {
        method: "POST",
        body: { fromGroupKey: "asset:BTC", targetGroupKey: "outcome:question:1", note: "x" },
      });
      expect(crossOrigin.status).toBe(400);
      expect(await crossOrigin.json()).toEqual({ error: "CROSS_ORIGIN" });

      const merged = await ops("/group-bindings/merge", lead, {
        method: "POST",
        body: {
          fromGroupKey: "asset:BTC",
          targetGroupKey: "asset:HYPE",
          note: "merge duplicate market rooms",
        },
      });
      expect(merged.status).toBe(200);
      expect(await merged.json()).toMatchObject({ moved: 1, targetGroupId: b });

      const source = await groupView(user, a);
      expect(source.archived).toBe(true);
      expect(source.movedToGroupId).toBe(b);
      expect(source.movedToName).toBe("HYPE");

      // 绑定改指：市场入口到 B，B 的绑定同时含原 A 的市场（operator 绑定）。
      clock.advance(5_001);
      expect(await marketGroup("perp:BTC")).toMatchObject({ state: "active", groupId: b });
      const search = await ops(`/group-bindings?q=${encodeURIComponent("asset:HYPE")}`, lead);
      const { groups } = await search.json<{
        groups: Array<{ groupKey: string; bindings: Array<{ marketRef: string; source: string }> }>;
      }>();
      const target = groups.find((group) => group.groupKey === "asset:HYPE");
      expect(target?.bindings.map((binding) => binding.marketRef).sort()).toEqual([
        "perp:BTC",
        "perp:HYPE",
      ]);
      expect(target?.bindings.find((binding) => binding.marketRef === "perp:BTC")?.source).toBe(
        "operator",
      );

      // 合并源退出自动群登记：对账不会把它复活。
      const row = await env.SOCIAL_DB.prepare(
        "SELECT retired_at FROM auto_groups WHERE group_id = ?",
      )
        .bind(a)
        .first<{ retired_at: string | null }>();
      expect(row?.retired_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "虚群的绑定直接写 operator 绑定、不落地；拆分到已有群的群键被拒",
    async () => {
      const user = await groupUser();
      const lead = await seedOperator("lead");
      const btc = await joinMarket(user.token, "perp:BTC");
      await flushGroupProjections(btc);

      // HYPE 没人加入过 = 虚群（绑定还是现算的）。
      const search = await ops("/group-bindings?q=HYPE", lead);
      const before = await search.json<{
        groups: Array<{ groupKey: string; lifecycle: string; bindings: Array<{ source: string }> }>;
      }>();
      expect(before.groups).toEqual([
        expect.objectContaining({
          groupKey: "asset:HYPE",
          lifecycle: "virtual",
          bindings: [expect.objectContaining({ source: "computed" })],
        }),
      ]);

      const taken = await ops("/group-bindings/move", lead, {
        method: "POST",
        body: {
          action: "split",
          fromGroupKey: "asset:HYPE",
          marketRefs: ["perp:HYPE"],
          targetGroupKey: "asset:BTC",
          note: "wrong key",
        },
      });
      expect(taken.status).toBe(409);
      expect(await taken.json()).toEqual({ error: "KEY_TAKEN" });

      const moved = await ops("/group-bindings/move", lead, {
        method: "POST",
        body: {
          action: "move",
          fromGroupKey: "asset:HYPE",
          marketRefs: ["perp:HYPE"],
          targetGroupKey: "asset:BTC",
          note: "same community",
        },
      });
      expect(moved.status).toBe(200);
      expect(await moved.json()).toMatchObject({ moved: 1, archived: false, targetGroupId: btc });

      // 没有为 asset:HYPE 落地任何群；市场入口直接到 BTC 群。
      const landed = await env.SOCIAL_DB.prepare(
        "SELECT COUNT(*) AS n FROM auto_groups WHERE group_key = 'asset:HYPE'",
      ).first<{ n: number }>();
      expect(landed?.n).toBe(0);
      const binding = await env.SOCIAL_DB.prepare(
        "SELECT group_key, source FROM group_market_bindings WHERE market_ref = 'perp:HYPE' AND closed_at IS NULL",
      ).first<{ group_key: string; source: string }>();
      expect(binding).toEqual({ group_key: "asset:BTC", source: "operator" });
      clock.advance(5_001);
      expect(await marketGroup("perp:HYPE")).toMatchObject({ state: "active", groupId: btc });
    },
    TIMEOUT_MS,
  );

  it(
    "模板改一次未覆盖的群立即生效，单群覆盖逐字段不跟随并投影到 Overridden in；版本历史带原因",
    async () => {
      const user = await groupUser();
      const lead = await seedOperator("lead");
      const a = await joinMarket(user.token, "perp:BTC");
      const b = await joinMarket(user.token, "perp:HYPE");
      await flushGroupProjections(a);
      await flushGroupProjections(b);

      const v2 = await saveTemplate(lead, {
        defaultChannelName: "general",
        staffChannelName: "staff",
        rules: "v2 rules",
      });
      expect(v2.status).toBe(200);
      expect((await groupView(user, a)).rules).toBe("v2 rules");
      expect((await groupView(user, b)).rules).toBe("v2 rules");

      const overridden = await ops(`/groups/${a}/template-overrides`, lead, {
        method: "PATCH",
        body: { field: "rules", value: { rules: "alpha-only rules" }, note: "busy room" },
      });
      expect(overridden.status).toBe(200);
      expect(await overridden.json()).toMatchObject({ overriddenFields: ["rules"] });
      const mentions = await ops(`/groups/${a}/template-overrides`, lead, {
        method: "PATCH",
        body: {
          field: "mentionLimit",
          value: { mentionLimit: 2, newMemberMentionLimit: 1 },
          note: "mention spam",
        },
      });
      expect(mentions.status).toBe(200);
      const badValue = await ops(`/groups/${a}/template-overrides`, lead, {
        method: "PATCH",
        body: { field: "autoHoldReports", value: { autoHoldReports: 0 }, note: "x" },
      });
      expect(badValue.status).toBe(400);

      const v3 = await saveTemplate(lead, {
        defaultChannelName: "general",
        staffChannelName: "staff",
        rules: "v3 rules",
        moderation: { rateLimitMessages: 9 },
        blockedTerms: ["fixed match*"],
      });
      expect(v3.status).toBe(200);
      expect((await groupView(user, a)).rules).toBe("alpha-only rules");
      expect((await groupView(user, b)).rules).toBe("v3 rules");

      // 版本只追加：v1 / v2 / v3 都在，读端取最新；原因来自 ops_audit。
      const versions = await ops("/group-config/templates/asset/versions", lead);
      const body = await versions.json<{
        versions: Array<{ version: number; reason: string | null }>;
      }>();
      expect(body.versions.map((item) => item.version)).toEqual([3, 2, 1]);
      expect(body.versions[0]?.reason).toBe("tune defaults");

      // 单群覆盖按字段冻结：覆盖只写 rules / 提及上限，其余仍跟随模板（含 v3 的新限速与屏蔽词）。
      const config = await ops(`/groups/${a}/config`, lead);
      const detail = await config.json<{
        overriddenFields: string[];
        effective: {
          rules: string;
          blockedTerms: string[];
          moderation: { rateLimitMessages: number; mentionLimit: number };
        };
      }>();
      expect(detail.overriddenFields).toEqual(["rules", "mentionLimit"]);
      expect(detail.effective).toMatchObject({
        rules: "alpha-only rules",
        blockedTerms: ["fixed match*"],
        moderation: { rateLimitMessages: 9, mentionLimit: 2 },
      });

      // Overridden in：覆盖投影到 D1，按字段统计。
      const overview = await ops("/group-config", lead);
      const counts = await overview.json<{
        usage: { asset: number };
        overrideCounts: { asset: Record<string, number> };
      }>();
      expect(counts.usage.asset).toBe(2);
      expect(counts.overrideCounts.asset).toEqual({ rules: 1, mentionLimit: 1 });

      // 清除一个覆盖：回到模板值，投影同步删掉。
      const cleared = await ops(`/groups/${a}/template-overrides`, lead, {
        method: "PATCH",
        body: { field: "rules", value: null, note: "back to normal" },
      });
      expect(cleared.status).toBe(200);
      expect((await groupView(user, a)).rules).toBe("v3 rules");
      const after = await (
        await ops("/group-config", lead)
      ).json<{
        overrideCounts: { asset: Record<string, number> };
      }>();
      expect(after.overrideCounts.asset).toEqual({ mentionLimit: 1 });
    },
    TIMEOUT_MS,
  );

  it(
    "平台词条三种类型：正则缺样例 / 样例不过 / 超长 / 嵌套重复被拒，合法词条写入新版本并沿用旧词条",
    async () => {
      const lead = await seedOperator("lead");
      const save = (entries: unknown[]) =>
        ops("/group-config/platform/blocked-terms", lead, {
          method: "PUT",
          body: { entries, reason: "update", change: "test" },
        });
      const regex = (pattern: string, match: string[], noMatch: string[]) => ({
        kind: "regex",
        pattern,
        samples: { match, noMatch },
      });

      // 上一版本已有的词条原样沿用（内置的 seed\s*phrase 不重新校验），新词条才严格校验。
      const missing = await save([regex("rug\\s*pull", ["rug pull incoming"], [])]);
      expect(missing.status).toBe(400);
      expect(await missing.json()).toMatchObject({ error: "MISSING_SAMPLES" });
      const tooLong = await save([regex("a".repeat(201), ["a"], ["b"])]);
      expect(await tooLong.json()).toMatchObject({ error: "PATTERN_TOO_LONG" });
      const sampleMiss = await save([regex("rug\\s*pull", ["totally different"], ["fine"])]);
      expect(await sampleMiss.json()).toMatchObject({ error: "SAMPLE_FAILED" });
      const nested = await save([
        regex("(wallet\\s*connect\\s*)+(support)+", ["walletconnect support"], ["x"]),
      ]);
      expect(await nested.json()).toMatchObject({ error: "NESTED_REPEAT" });

      // 预览接口与保存同一套判据。
      const check = await ops("/group-config/platform/blocked-terms/check", lead, {
        method: "POST",
        body: regex("rug\\s*pull", ["rug pull incoming"], ["rugs are nice"]),
      });
      expect(await check.json()).toMatchObject({
        error: null,
        samples: [
          { expected: "match", matched: true, pass: true },
          { expected: "noMatch", matched: false, pass: true },
        ],
      });

      const live = await (
        await ops("/group-config", lead)
      ).json<{
        blockedTerms: { version: number; entries: Array<{ pattern: string }> };
      }>();
      const valid = await save([
        ...live.blockedTerms.entries,
        regex("rug\\s*pull", ["rug pull incoming"], ["rugs are nice"]),
        { kind: "wildcard", pattern: "free * airdrop" },
      ]);
      expect(valid.status).toBe(200);
      const saved = await valid.json<{
        blockedTerms: { version: number; entries: Array<{ pattern: string; addedBy: string }> };
      }>();
      expect(saved.blockedTerms.version).toBe(2);
      expect(saved.blockedTerms.entries).toHaveLength(live.blockedTerms.entries.length + 2);
      expect(saved.blockedTerms.entries[0]?.addedBy).toBe("system");
      expect(saved.blockedTerms.entries.at(-1)).toMatchObject({ addedBy: lead.operatorId });

      const history = await (
        await ops("/group-config/platform/blocked-terms/versions", lead)
      ).json<{
        versions: Array<{ version: number; reason: string | null }>;
      }>();
      expect(history.versions.map((row) => [row.version, row.reason])).toEqual([
        [2, "update"],
        [1, null],
      ]);

      // 链接白名单：短链 / 邀请链接永远拒。
      const blocked = await ops("/group-config/platform/link-allowlist", lead, {
        method: "PUT",
        body: { hosts: ["t.me"], reason: "x" },
      });
      expect(await blocked.json()).toEqual({ error: "PLATFORM_BLOCKED_HOST" });
    },
    TIMEOUT_MS,
  );

  it(
    "运营建官方群：简介 / 可见性 / 初始频道落库；任命 moderator",
    async () => {
      const lead = await seedOperator("lead");
      const created = await ops("/groups", lead, {
        method: "POST",
        body: {
          name: "Sigla Traders Lounge",
          description: "Talk markets with other Sigla traders.",
          visibility: "public",
          approvalRequired: false,
          defaultChannelName: "general",
          channels: [
            { name: "announcements", audience: "members", postPolicy: "staff" },
            { name: "staff", audience: "staff", postPolicy: "staff" },
          ],
          reason: "official room",
        },
      });
      expect(created.status).toBe(201);
      const { groupId } = await created.json<{ groupId: string }>();
      const view = await social(`/groups/${groupId}`, "GET");
      expect(view.status).toBe(200);
      expect(await view.json<GroupView>()).toMatchObject({
        name: "Sigla Traders Lounge",
        description: "Talk markets with other Sigla traders.",
        official: true,
        origin: "user",
        archived: false,
      });
      await flushGroupProjections(groupId);
      const detail = await (
        await ops(`/groups/${groupId}`, lead)
      ).json<{
        group: {
          visibility: string;
          officialGroup: boolean;
          channels: Array<{ name: string; audience: string }>;
        };
      }>();
      expect(detail.group).toMatchObject({ visibility: "public", officialGroup: true });
      expect(detail.group.channels).toEqual([
        expect.objectContaining({ name: "general", audience: "members" }),
        expect.objectContaining({ name: "announcements", audience: "members" }),
        expect.objectContaining({ name: "staff", audience: "staff" }),
      ]);

      // 私密官方群：邀请需审批；重复频道名整次拒绝。
      const duplicate = await ops("/groups", lead, {
        method: "POST",
        body: {
          name: "Sigla VIP",
          description: null,
          visibility: "private",
          approvalRequired: true,
          defaultChannelName: "general",
          channels: [{ name: "General", audience: "members", postPolicy: "everyone" }],
          reason: "x",
        },
      });
      expect(duplicate.status).toBe(400);
      expect(await duplicate.json()).toEqual({ error: "INVALID_CHANNELS" });

      // 自动群任命 moderator：目标必须是本群成员。
      const user = await groupUser();
      const auto = await joinMarket(user.token, "perp:BTC");
      const promoted = await ops(`/groups/${auto}/moderator`, lead, {
        method: "POST",
        body: { user: user.userId, role: "moderator", note: "help out" },
      });
      expect(promoted.status).toBe(200);
      expect(await promoted.json()).toEqual({ role: "moderator", userId: user.userId });
      expect((await groupView(user, auto)).myRole).toBe("moderator");

      // 官方群也能任命（ADR-0278 §5，SIGLA-2345）：按用户名找人；备注必填。
      expect((await joinGroup(user, groupId)).status).toBe(200);
      expect(
        (
          await ops(`/groups/${groupId}/moderator`, lead, {
            method: "POST",
            body: { user: `@${user.username}`, role: "moderator" },
          })
        ).status,
      ).toBe(400);
      const official = await ops(`/groups/${groupId}/moderator`, lead, {
        method: "POST",
        body: { user: `@${user.username}`, role: "moderator", note: "community helper" },
      });
      expect(official.status).toBe(200);
      expect((await groupView(user, groupId)).myRole).toBe("moderator");
    },
    TIMEOUT_MS,
  );
});
