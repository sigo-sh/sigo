/**
 * 自动群对账（SIGLA-2300，ADR-0280 §5 / PRD §I）在真 workerd 里：经 Worker 的 `scheduled` 入口跑一轮，
 * 用夹具化的 HL 元数据推进归档与复活；归档群只读、成员仍可读、发言回 `GROUP_ARCHIVED`；outcome 群归档关绑定、
 * 群键退休后同一 id 复用落地新群；归档满 1 年的群删除（R2 前缀 + 群 DO + D1 登记）。
 *
 * HL `/info` 用夹具顶（唯一替身）：perps / spot / outcome 三道 `/server` 门与市场快照原样上场。
 */
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MarketGroupJoinResponse } from "@sigla/social/server";

import server from "../../index";
import { clock, resetUsers, runtime, SETTLE_WAIT } from "../users/testing/pairingTestKit";
import { resetGroupMarketUniverseCache } from "./groupMarketUniverse";
import {
  connectGroup,
  flushGroupProjections,
  groupUser,
  groupView,
  historyPage,
  joinGroup as joinUserGroup,
  relaxGroupRules,
  resetGroups,
  resetSocial,
  sendGroupText,
  social,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;
const DAY = 86_400_000;

const USDC = "0x6d1e7cde53ba9467b783cb7c530ce054";

function perp(name: string, extra: Record<string, unknown> = {}) {
  return { name, szDecimals: 2, maxLeverage: 10, marginTableId: 10, ...extra };
}

function spotToken(index: number, name: string, tokenId: string) {
  return {
    name,
    szDecimals: 2,
    weiDecimals: 8,
    index,
    tokenId,
    isCanonical: false,
    evmContract: null,
    fullName: null,
  };
}

function outcomeFixture(outcomeId: number, name: string) {
  return {
    outcome: outcomeId,
    name,
    description: name,
    sideSpecs: [{ name: "Yes" }, { name: "No" }],
    quoteToken: "USDC",
  };
}

/** 可变夹具：用例里把市场「下架 / 结算」就是改这里（HL 没有事件推送，对账只读快照）。 */
const HL_INFO: Record<string, unknown> = {
  perpDexs: [null],
  allPerpMetas: [{ universe: [perp("BTC")], marginTables: [], collateralToken: 0 }],
  spotMeta: {
    tokens: [spotToken(0, "USDC", USDC)],
    universe: [],
  },
  outcomeMeta: {
    outcomes: [outcomeFixture(900, "Fed cut in December?")],
    questions: [],
  },
  outcomeTemplates: [],
  perpCategories: [],
};

function resetHlInfo(): void {
  HL_INFO["allPerpMetas"] = [{ universe: [perp("BTC")], marginTables: [], collateralToken: 0 }];
  HL_INFO["outcomeMeta"] = {
    outcomes: [outcomeFixture(900, "Fed cut in December?")],
    questions: [],
  };
}

function mockHyperliquid() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("hyperliquid")) throw new Error(`unexpected fetch ${url}`);
    const { type } = JSON.parse(String(init?.body ?? "{}")) as { type: string };
    if (!(type in HL_INFO)) return new Response("unknown type", { status: 422 });
    return Response.json(HL_INFO[type]);
  });
}

/** 经 Worker 的 `scheduled` 入口跑一轮对账（与生产同一条路径），等它排的 waitUntil 全部结束。 */
async function runScheduled(nowMs: number): Promise<void> {
  resetGroupMarketUniverseCache();
  const pending: Promise<unknown>[] = [];
  server.scheduled({ scheduledTime: nowMs } as unknown as ScheduledController, runtime, {
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
  } as unknown as ExecutionContext);
  await Promise.all(pending);
}
function joinMarket(token: string, market: string) {
  return social(`/market-groups/${encodeURIComponent(market)}/join`, "POST", undefined, token);
}

function marketGroup(market: string) {
  return social(`/market-groups/${encodeURIComponent(market)}`, "GET");
}

async function archivedAtOf(groupId: string): Promise<string | null> {
  const row = await env.SOCIAL_DB.prepare(
    "SELECT archived_at FROM group_directory WHERE group_id = ?",
  )
    .bind(groupId)
    .first<{ archived_at: string | null }>();
  return row?.archived_at ?? null;
}

async function inboxEntry(userId: string, groupId: string) {
  return runInDurableObject(env.SOCIAL_INBOX.getByName(userId), (_instance, state) =>
    state.storage.sql
      .exec<{ archived_at: string | null; name: string }>(
        "SELECT archived_at, name FROM inbox_group_entries WHERE group_id = ?",
        groupId,
      )
      .toArray(),
  );
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  resetHlInfo();
  resetGroupMarketUniverseCache();
  mockHyperliquid();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("asset 群：下架满 7 天归档、重新可交易复活", () => {
  it(
    "scheduled 推进：宽限期不归档；满 7 天归档（只读、仍可读历史、发言 GROUP_ARCHIVED）；重新可交易后复活",
    async () => {
      const a = await groupUser();
      const joined = await (await joinMarket(a.token, "perp:BTC")).json<MarketGroupJoinResponse>();
      const { groupId } = joined;
      const view = await groupView(a, groupId);
      const channelId = view.channels[0]!.channelId;

      // 先发一条，归档后验证历史仍可读。
      const { socket } = await connectGroup(a, groupId, { watch: channelId });
      await relaxGroupRules(groupId);
      await sendGroupText(socket, channelId, "before delisting");

      // BTC 下架（`universe[].isDelisted`）：第一轮只记宽限起点。
      HL_INFO["allPerpMetas"] = [
        { universe: [perp("BTC", { isDelisted: true })], marginTables: [], collateralToken: 0 },
      ];
      const t0 = clock.now();
      await runScheduled(t0);
      await flushGroupProjections(groupId);
      expect(await archivedAtOf(groupId)).toBeNull();
      expect((await groupView(a, groupId)).archived).toBe(false);

      // 连续满 7 天：归档。目录投影带归档时刻（退出发现 / 搜索的判据），本人收件箱条目也变只读。
      await runScheduled(t0 + 7 * DAY);
      await flushGroupProjections(groupId);
      expect(await archivedAtOf(groupId)).toBe(new Date(t0 + 7 * DAY).toISOString());
      expect((await groupView(a, groupId)).archived).toBe(true);
      expect(await inboxEntry(a.userId, groupId)).toEqual([
        expect.objectContaining({ archived_at: new Date(t0 + 7 * DAY).toISOString() }),
      ]);

      // 成员仍可读历史。
      const page = await historyPage(a, groupId, channelId);
      expect(page.messages.map((message) => message.body)).toContain("before delisting");
      // 归档群发言：GROUP_ARCHIVED（ADR-0280 §5）。
      expect(await sendGroupText(socket, channelId, "too late")).toMatchObject({
        ok: false,
        error: "GROUP_ARCHIVED",
      });

      // 重新可交易：同一个群复活（历史与成员都在），可以继续发言。
      HL_INFO["allPerpMetas"] = [{ universe: [perp("BTC")], marginTables: [], collateralToken: 0 }];
      await runScheduled(t0 + 8 * DAY);
      await flushGroupProjections(groupId);
      expect(await archivedAtOf(groupId)).toBeNull();
      expect((await groupView(a, groupId)).archived).toBe(false);
      expect(await inboxEntry(a.userId, groupId)).toEqual([
        expect.objectContaining({ archived_at: null }),
      ]);
      expect(await sendGroupText(socket, channelId, "back again")).toMatchObject({ ok: true });
    },
    TIMEOUT_MS,
  );
});

describe("outcome 群：结算后 7 天赛后期归档、关绑定与群键退休", () => {
  it(
    "结算满 7 天归档；绑定关闭；HL 复用同一 outcomeId 时落地新群；归档满 1 年删除（含 R2 前缀）",
    async () => {
      const a = await groupUser();
      const first = await (
        await joinMarket(a.token, "outcome:900")
      ).json<MarketGroupJoinResponse>();
      const oldGroupId = first.groupId;
      // 归档段 / 图片的对象按 groupId 分前缀，删除时整前缀清掉。
      await env.SOCIAL_GROUP_BUCKET.put(`group-archive/${oldGroupId}/c/1-2.r0.ndjson.gz`, "x");
      await env.SOCIAL_GROUP_BUCKET.put(`group-media/${oldGroupId}/c/u`, "x");

      // standalone outcome 结算后从 `outcomeMeta` 下架（官方 `settledOutcome` 才能回查 spec）。
      HL_INFO["outcomeMeta"] = { outcomes: [], questions: [] };
      const t0 = clock.now();
      await runScheduled(t0);
      await flushGroupProjections(oldGroupId);
      expect(await archivedAtOf(oldGroupId)).toBeNull();

      await runScheduled(t0 + 7 * DAY);
      await flushGroupProjections(oldGroupId);
      expect(await archivedAtOf(oldGroupId)).toBe(new Date(t0 + 7 * DAY).toISOString());
      const binding = await env.SOCIAL_DB.prepare(
        "SELECT closed_at FROM group_market_bindings WHERE group_key = 'outcome:standalone:900'",
      ).first<{ closed_at: string | null }>();
      expect(binding?.closed_at).toBe(new Date(t0 + 7 * DAY).toISOString());
      const generation = await env.SOCIAL_DB.prepare(
        "SELECT retired_at FROM auto_groups WHERE group_id = ?",
      )
        .bind(oldGroupId)
        .first<{ retired_at: string | null }>();
      expect(generation?.retired_at).toBe(new Date(t0 + 7 * DAY).toISOString());

      // HL 复用同一个 outcomeId：旧群键已退休 → 预览是虚群，加入落地的是新群。
      HL_INFO["outcomeMeta"] = {
        outcomes: [outcomeFixture(900, "Fed cut in December?")],
        questions: [],
      };
      resetGroupMarketUniverseCache();
      const preview = await (
        await marketGroup("outcome:900")
      ).json<{
        state: string;
        groupId: string | null;
      }>();
      expect(preview).toMatchObject({ state: "virtual", groupId: null });
      const second = await (
        await joinMarket(a.token, "outcome:900")
      ).json<MarketGroupJoinResponse>();
      expect(second.groupId).not.toBe(oldGroupId);
      expect(second.materialized).toBe(true);

      // 归档满 1 年：旧群（不是新群）连同 R2 前缀与 D1 登记删除。
      await runScheduled(t0 + 7 * DAY + 365 * DAY);
      await flushGroupProjections(second.groupId);
      const oldRow = await env.SOCIAL_DB.prepare(
        "SELECT group_id FROM auto_groups WHERE group_id = ?",
      )
        .bind(oldGroupId)
        .first<{ group_id: string }>();
      expect(oldRow).toBeNull();
      const oldDirectory = await env.SOCIAL_DB.prepare(
        "SELECT group_id FROM group_directory WHERE group_id = ?",
      )
        .bind(oldGroupId)
        .first<{ group_id: string }>();
      expect(oldDirectory).toBeNull();
      const listed = await env.SOCIAL_GROUP_BUCKET.list({ prefix: `group-archive/${oldGroupId}/` });
      expect(listed.objects).toEqual([]);
      const media = await env.SOCIAL_GROUP_BUCKET.list({ prefix: `group-media/${oldGroupId}/` });
      expect(media.objects).toEqual([]);
      // 新群还在。
      const newRow = await env.SOCIAL_DB.prepare(
        "SELECT group_id FROM auto_groups WHERE group_id = ?",
      )
        .bind(second.groupId)
        .first<{ group_id: string }>();
      expect(newRow?.group_id).toBe(second.groupId);

      // 群 DO 侧：成员收件箱条目已移除，存储已清空（群页 404）。
      await runDurableObjectAlarm(env.SOCIAL_GROUP.getByName(oldGroupId));
      await vi.waitFor(async () => {
        expect(await inboxEntry(a.userId, oldGroupId)).toEqual([]);
      }, SETTLE_WAIT);
      const response = await social(`/groups/${oldGroupId}`, "GET", undefined, a.token);
      expect(response.status).toBe(404);
    },
    TIMEOUT_MS,
  );
});

describe("recurring 系列群：新一期自动绑到系列群", () => {
  it(
    "新一期出现在快照里时补绑定；系列群没有在架期的连续 7 天才归档",
    async () => {
      const a = await groupUser();
      const series = (outcomeId: number, name: string, index: number) => ({
        ...outcomeFixture(outcomeId, name),
        description: `class:priceBinary|underlying:BTC|expiry:20261110-0600|period:1d|index:${index}`,
      });
      HL_INFO["outcomeMeta"] = { outcomes: [series(3001, "BTC above 84601?", 0)], questions: [] };
      resetGroupMarketUniverseCache();
      const joined = await (
        await joinMarket(a.token, "outcome:3001")
      ).json<MarketGroupJoinResponse>();
      const { groupId } = joined;

      // 下一期上市：同一系列的新 outcomeId 没有绑定 → 对账补一条（不改已有绑定）。
      HL_INFO["outcomeMeta"] = {
        outcomes: [series(3001, "BTC above 84601?", 0), series(3002, "BTC above 85000?", 1)],
        questions: [],
      };
      const t0 = clock.now();
      await runScheduled(t0);
      const bindings = await env.SOCIAL_DB.prepare(
        "SELECT market_ref, closed_at FROM group_market_bindings WHERE group_key = ? ORDER BY market_ref",
      )
        .bind("outcome:recurring:priceBinary:BTC:1d")
        .all<{ market_ref: string; closed_at: string | null }>();
      expect(bindings.results).toEqual([
        { market_ref: "outcome:3001", closed_at: null },
        { market_ref: "outcome:3002", closed_at: null },
      ]);

      // 两期都下架：第一次观测到全部不可交易只记宽限，连续 7 天后归档；系列群不退休（新一期要复活同一个群）。
      HL_INFO["outcomeMeta"] = { outcomes: [], questions: [] };
      await runScheduled(t0 + 7 * DAY);
      await flushGroupProjections(groupId);
      expect(await archivedAtOf(groupId)).toBeNull();
      await runScheduled(t0 + 14 * DAY);
      await flushGroupProjections(groupId);
      expect(await archivedAtOf(groupId)).toBe(new Date(t0 + 14 * DAY).toISOString());
      const generation = await env.SOCIAL_DB.prepare(
        "SELECT retired_at FROM auto_groups WHERE group_id = ?",
      )
        .bind(groupId)
        .first<{ retired_at: string | null }>();
      expect(generation?.retired_at).toBeNull();
      expect((await groupView(a, groupId)).archived).toBe(true);

      // 再下一期上市：同一个系列群复活并接上新一期。
      HL_INFO["outcomeMeta"] = {
        outcomes: [series(3003, "BTC above 86000?", 2)],
        questions: [],
      };
      await runScheduled(t0 + 15 * DAY);
      await flushGroupProjections(groupId);
      expect(await archivedAtOf(groupId)).toBeNull();
      const rebound = await env.SOCIAL_DB.prepare(
        "SELECT market_ref FROM group_market_bindings WHERE group_key = ? AND closed_at IS NULL ORDER BY market_ref",
      )
        .bind("outcome:recurring:priceBinary:BTC:1d")
        .all<{ market_ref: string }>();
      expect(rebound.results).toEqual([{ market_ref: "outcome:3003" }]);
      expect((await groupView(a, groupId)).archived).toBe(false);
    },
    TIMEOUT_MS,
  );
});

describe("归档群在会话列表与群页的行为", () => {
  it(
    "归档群仍能打开群页读历史（只读），但不能再加入",
    async () => {
      const owner = await groupUser();
      const outsider = await groupUser();
      const joined = await (
        await joinMarket(owner.token, "perp:BTC")
      ).json<MarketGroupJoinResponse>();
      HL_INFO["allPerpMetas"] = [
        { universe: [perp("BTC", { isDelisted: true })], marginTables: [], collateralToken: 0 },
      ];
      const t0 = clock.now();
      await runScheduled(t0);
      await runScheduled(t0 + 7 * DAY);
      await flushGroupProjections(joined.groupId);

      const view = await groupView(owner, joined.groupId);
      expect(view.archived).toBe(true);
      const page = await historyPage(owner, joined.groupId, view.channels[0]!.channelId);
      expect(page.messages).toHaveLength(1);
      // 新加入被拒（归档 = 不能发言、表情、加入）。
      expect((await joinUserGroup(outsider, joined.groupId)).status).toBe(409);
    },
    TIMEOUT_MS,
  );
});
