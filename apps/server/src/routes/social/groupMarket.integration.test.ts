/**
 * 自动群落地（SIGLA-2298，ADR-0280）在真 workerd 里：按市场找群（虚群 / 已落地 / 无群）、首次加入即落地、
 * 并发首次加入只产生一个 groupId、群规作为第一条系统消息、模板按引用取最新版本。
 * HL `/info` 用夹具顶（唯一替身）；perps / spot / outcome 三道 `/server` 门原样上场。
 */
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BUILT_IN_AUTO_GROUP_TEMPLATES,
  type GroupHeadsResponse,
  type GroupMessagePage,
  type MarketGroupJoinResponse,
  type MarketGroupResponse,
} from "@sigla/social/server";

import { clock, resetUsers } from "../users/testing/pairingTestKit";
import { resetGroupMarketUniverseCache } from "./groupMarketUniverse";
import { marketGroupPreviewCacheKey } from "./marketGroupRoutes";
import {
  connectGroup,
  execGroupSql,
  flushGroupProjections,
  groupUser,
  groupView,
  relaxGroupRules,
  resetGroups,
  resetSocial,
  sendGroupText,
  social,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

const UBTC = "0x8f254b963e8468305d409b33aa137c67";
const HYPE_SPOT = "0x0d01dc56dcaaca66ad901c959b4011ec";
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

/** HL testnet 形状的元数据夹具：主 dex BTC / HYPE / 已下架 OLD，HIP-3 xyz:TSLA，spot UNIT(→BTC) 与 HYPE，一个 outcome。 */
const HL_INFO: Record<string, unknown> = {
  perpDexs: [null, { name: "xyz", fullName: "XYZ", deployer: "0x0", oracleUpdater: null }],
  allPerpMetas: [
    {
      universe: [perp("BTC"), perp("HYPE"), perp("OLD", { isDelisted: true })],
      marginTables: [],
      collateralToken: 0,
    },
    { universe: [perp("xyz:TSLA")], marginTables: [], collateralToken: 0 },
  ],
  spotMeta: {
    tokens: [
      spotToken(0, "USDC", USDC),
      // testnet 显示名表：1129 UNIT → BTC。
      spotToken(1129, "UNIT", UBTC),
      spotToken(150, "HYPE", HYPE_SPOT),
    ],
    universe: [
      { tokens: [1129, 0], name: "@1129", index: 1, isCanonical: false },
      { tokens: [150, 0], name: "@150", index: 2, isCanonical: false },
    ],
  },
  outcomeMeta: {
    outcomes: [
      {
        outcome: 900,
        name: "Fed cut in December?",
        description: "Fed cut in December?",
        sideSpecs: [{ name: "Yes" }, { name: "No" }],
        quoteToken: "USDC",
      },
    ],
    questions: [],
  },
  outcomeTemplates: [],
  perpCategories: [],
};

function mockHyperliquid() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("hyperliquid")) throw new Error(`unexpected fetch ${url}`);
    const { type } = JSON.parse(String(init?.body ?? "{}")) as { type: string };
    if (!(type in HL_INFO)) return new Response("unknown type", { status: 422 });
    return Response.json(HL_INFO[type]);
  });
}

async function marketGroup(market: string): Promise<MarketGroupResponse> {
  const response = await social(`/market-groups/${encodeURIComponent(market)}`);
  expect(response.status).toBe(200);
  return response.json<MarketGroupResponse>();
}

function joinMarket(token: string, market: string) {
  return social(`/market-groups/${encodeURIComponent(market)}/join`, "POST", undefined, token);
}

/**
 * 每个用例开始前清掉本文件用到的市场预览缓存（ADR-0284 §1 的边缘缓存是跨请求 / 跨用例的）。
 * 用例内部改了群状态后再问，用 `clock.advance(5_001)` 换一个 5 秒桶（预览最多落后 5 秒是产品语义）。
 */
const PREVIEW_MARKETS = [
  "perp:BTC",
  "perp:HYPE",
  "perp:OLD",
  "perp:NOPE",
  "perp:xyz:TSLA",
  `spot:${UBTC}`,
  `spot:${HYPE_SPOT}`,
  "outcome:900",
  "outcome:1",
  "BTC",
];

async function clearPreviewCache(): Promise<void> {
  const cache = (globalThis as { caches?: { default?: { delete(key: string): Promise<boolean> } } })
    .caches?.default;
  if (cache === undefined) return;
  // 用例内可能 `clock.advance(5_001)` 换过桶：把接下来会用到的一串桶都清掉，避免读到上一个用例的那一版。
  for (let step = 0; step <= 10; step += 1)
    for (const market of PREVIEW_MARKETS)
      await cache.delete(marketGroupPreviewCacheKey(market, clock.now() + step * 5_001));
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  resetGroupMarketUniverseCache();
  await clearPreviewCache();
  mockHyperliquid();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("按市场找群", () => {
  it(
    "可交易市场没人加入时是虚群（资料现算、不占存储）；不可交易 / 不存在 / 畸形的没有群",
    async () => {
      expect(await marketGroup("perp:BTC")).toEqual({
        state: "virtual",
        groupId: null,
        name: "BTC",
        origin: "asset",
        official: true,
        memberCount: 0,
        onlineCount: 0,
        messages: [],
        headSeq: 0,
      });
      expect(await marketGroup("outcome:900")).toMatchObject({
        state: "virtual",
        origin: "outcome",
        name: "Fed cut in December?",
      });
      for (const market of ["perp:OLD", "perp:NOPE", "outcome:1", "BTC"])
        expect(await marketGroup(market)).toMatchObject({ state: "none", groupId: null });
      // 虚群不写任何存储。
      const rows = await env.SOCIAL_DB.prepare("SELECT COUNT(*) AS n FROM auto_groups").first<{
        n: number;
      }>();
      expect(rows?.n).toBe(0);
    },
    TIMEOUT_MS,
  );
});

describe("首次加入即落地", () => {
  it(
    "从 spot UNIT 进 BTC 群：落地 + 加入；群规是默认频道第一条系统消息；perp BTC 打开的是同一个群",
    async () => {
      const a = await groupUser();
      const joined = await joinMarket(a.token, `spot:${UBTC}`);
      expect(joined.status).toBe(200);
      const { groupId, role, materialized } = await joined.json<MarketGroupJoinResponse>();
      expect({ role, materialized }).toEqual({ role: "member", materialized: true });

      const view = await groupView(a, groupId);
      expect(view).toMatchObject({
        name: "BTC",
        origin: "asset",
        visibility: "public",
        official: true,
        memberCount: 1,
        myRole: "member",
      });
      expect(view.rules).toContain("hosted by Sigla");
      // 绑定市场下发给壳算持仓徽章（SIGLA-2328）：落地时写下该群键的全部绑定。
      expect(view.boundMarkets).toEqual(["perp:BTC", `spot:${UBTC}`]);
      // 会话列表群头带头像素材（SIGLA-2332）：群键 + 官方标识，壳据此画币种图标 + 官方角标。
      await flushGroupProjections(groupId);
      const heads = await social("/inbox/group-heads", "GET", undefined, a.token);
      expect((await heads.json<GroupHeadsResponse>()).groups).toMatchObject([
        { groupId, groupKey: "asset:BTC", official: true, iconUrl: null },
      ]);
      // staff 频道已建，但 member 看不到；默认频道 seq 1 = 群规。
      expect(view.channels).toEqual([
        expect.objectContaining({ name: "general", isDefault: true, lastSeq: 1 }),
      ]);
      const channelId = view.channels[0]!.channelId;
      const page = await social(
        `/groups/${groupId}/channels/${channelId}/messages`,
        "GET",
        undefined,
        a.token,
      );
      const { messages } = await page.json<GroupMessagePage>();
      expect(messages).toEqual([
        expect.objectContaining({ seq: 1, kind: "system", systemKind: "rules", body: null }),
      ]);

      expect(await marketGroup("perp:BTC")).toEqual({
        state: "active",
        groupId,
        name: "BTC",
        origin: "asset",
        official: true,
        memberCount: 1,
        onlineCount: 0,
        messages: [],
        headSeq: 1,
      });
      // 绑定随落地持久化：快照里解析到 asset:BTC 的全部可交易市场。
      const bindings = await env.SOCIAL_DB.prepare(
        "SELECT market_ref, group_key, source FROM group_market_bindings ORDER BY market_ref",
      ).all<{ market_ref: string; group_key: string; source: string }>();
      expect(bindings.results).toEqual([
        { market_ref: "perp:BTC", group_key: "asset:BTC", source: "auto" },
        { market_ref: `spot:${UBTC}`, group_key: "asset:BTC", source: "auto" },
      ]);
      // 群目录投影带群键与 official。
      await flushGroupProjections(groupId);
      const directory = await env.SOCIAL_DB.prepare(
        "SELECT origin, owner_id, group_key, official FROM group_directory WHERE group_id = ?",
      )
        .bind(groupId)
        .first();
      expect(directory).toEqual({
        origin: "asset",
        owner_id: null,
        group_key: "asset:BTC",
        official: 1,
      });
    },
    TIMEOUT_MS,
  );

  it(
    "并发两人首次加入只产生一个 groupId",
    async () => {
      const [a, b] = await Promise.all([groupUser(), groupUser()]);
      const responses = await Promise.all([
        joinMarket(a.token, "perp:HYPE"),
        joinMarket(b.token, `spot:${HYPE_SPOT}`),
      ]);
      const bodies = await Promise.all(
        responses.map((response) => {
          expect(response.status).toBe(200);
          return response.json<MarketGroupJoinResponse>();
        }),
      );
      expect(bodies[0]!.groupId).toBe(bodies[1]!.groupId);
      expect(bodies.filter((body) => body.materialized)).toHaveLength(1);
      const rows = await env.SOCIAL_DB.prepare("SELECT group_key, group_id FROM auto_groups").all<{
        group_key: string;
        group_id: string;
      }>();
      expect(rows.results).toEqual([{ group_key: "asset:HYPE", group_id: bodies[0]!.groupId }]);
      expect(await marketGroup("perp:HYPE")).toMatchObject({ state: "active", memberCount: 2 });
    },
    TIMEOUT_MS,
  );

  it(
    "D1 已认领、群 DO 没建成（落地中途失败）：仍显示虚群，下一次加入用同一个 groupId 补建",
    async () => {
      const a = await groupUser();
      const stranded = "grp_01KS1G1A00000000000000STRD";
      await env.SOCIAL_DB.prepare(
        "INSERT INTO auto_groups (group_key, group_id, template_kind, created_at) VALUES ('asset:BTC', ?, 'asset', ?)",
      )
        .bind(stranded, new Date(clock.now()).toISOString())
        .run();
      expect(await marketGroup("perp:BTC")).toMatchObject({ state: "virtual", groupId: null });
      const joined = await joinMarket(a.token, "perp:BTC");
      expect(joined.status).toBe(200);
      expect(await joined.json()).toEqual({
        groupId: stranded,
        role: "member",
        materialized: true,
      });
      clock.advance(5_001);
      expect(await marketGroup("perp:BTC")).toMatchObject({ state: "active", groupId: stranded });
    },
    TIMEOUT_MS,
  );

  it(
    "没设用户名不能加入；没有群的市场加入回 404",
    async () => {
      const unnamed = await groupUser({ named: false });
      const named = await groupUser();
      expect((await joinMarket(unnamed.token, "perp:BTC")).status).toBe(403);
      const none = await joinMarket(named.token, "perp:OLD");
      expect(none.status).toBe(404);
      expect(await none.json()).toEqual({ error: "GROUP_NOT_FOUND" });
    },
    TIMEOUT_MS,
  );
});

describe("模板按引用取最新版本", () => {
  it("迁移播种的 v1 与内置兜底模板逐字一致", async () => {
    const rows = await env.SOCIAL_DB.prepare(
      "SELECT kind, body_json FROM auto_group_templates WHERE version = 1 ORDER BY kind",
    ).all<{ kind: "asset" | "outcome"; body_json: string }>();
    expect(rows.results.map((row) => row.kind)).toEqual(["asset", "outcome"]);
    for (const row of rows.results) {
      const { defaultChannelName, staffChannelName, rules } =
        BUILT_IN_AUTO_GROUP_TEMPLATES[row.kind];
      expect(JSON.parse(row.body_json)).toEqual({ defaultChannelName, staffChannelName, rules });
    }
  });

  it(
    "模板出 v2 后，已落地群的群规立即跟着变（SIGLA-2314 去掉了 60 秒版本指针缓存）",
    async () => {
      const a = await groupUser();
      const { groupId } = await (
        await joinMarket(a.token, "perp:xyz:TSLA")
      ).json<MarketGroupJoinResponse>();
      expect((await groupView(a, groupId)).rules).toContain("hosted by Sigla");
      await env.SOCIAL_DB.prepare(
        "INSERT INTO auto_group_templates (kind, version, body_json, created_at) VALUES ('asset', 2, ?, ?)",
      )
        .bind(
          JSON.stringify({
            defaultChannelName: "general",
            staffChannelName: "staff",
            rules: "v2 rules",
          }),
          new Date(clock.now()).toISOString(),
        )
        .run();
      expect((await groupView(a, groupId)).rules).toBe("v2 rules");
    },
    TIMEOUT_MS,
  );
});

describe("嵌入预览（ADR-0284 §1）", () => {
  it(
    "四种 state：虚群 / 已落地 / 已归档 / 没有群",
    async () => {
      const a = await groupUser();
      // 虚群：没有人加入，不占存储。
      expect(await marketGroup("perp:HYPE")).toMatchObject({ state: "virtual", groupId: null });
      // 已落地。
      const joined = await (await joinMarket(a.token, "perp:HYPE")).json<MarketGroupJoinResponse>();
      // 换缓存桶再问：同一个桶内不该期待落地后的新状态（预览最多落后 5 秒，ADR-0284 §1）。
      clock.advance(5_001);
      expect(await marketGroup("perp:HYPE")).toMatchObject({
        state: "active",
        groupId: joined.groupId,
      });
      // 已归档：另一个市场的群落地后直接写归档时刻（归档由对账推进，这里只验预览的 state 投影）。
      const archived = await (
        await joinMarket(a.token, "perp:xyz:TSLA")
      ).json<MarketGroupJoinResponse>();
      await execGroupSql(
        archived.groupId,
        "UPDATE group_profile SET archived_at = ?",
        new Date(clock.now()).toISOString(),
      );
      expect(await marketGroup("perp:xyz:TSLA")).toMatchObject({
        state: "archived",
        groupId: archived.groupId,
      });
      // 没有群：不可交易的市场。
      expect(await marketGroup("perp:OLD")).toMatchObject({
        state: "none",
        groupId: null,
        onlineCount: 0,
        messages: [],
        headSeq: 0,
      });
    },
    TIMEOUT_MS,
  );

  it(
    "同一市场对登录 / 未登录返回同一份（响应与身份无关）、边缘缓存 5 秒",
    async () => {
      const a = await groupUser();
      const { groupId } = await (
        await joinMarket(a.token, "perp:HYPE")
      ).json<MarketGroupJoinResponse>();
      const anonymous = await marketGroup("perp:HYPE");
      // 换一个缓存桶再问（带会话）：必须回源，且与匿名那份逐字段相同。
      clock.advance(5_001);
      const authed = await social(
        `/market-groups/${encodeURIComponent("perp:HYPE")}`,
        "GET",
        undefined,
        a.token,
      );
      expect(authed.status).toBe(200);
      expect(await authed.json<MarketGroupResponse>()).toEqual(anonymous);
      // 同一桶内两次请求走边缘缓存，内容一致。
      expect(await marketGroup("perp:HYPE")).toEqual(anonymous);
      expect(anonymous).toMatchObject({ state: "active", groupId });
    },
    TIMEOUT_MS,
  );

  it(
    "预览给默认频道最新 3 条（旧 → 新、带角色）与在线数；群规系统消息不进预览",
    async () => {
      const a = await groupUser();
      const { groupId } = await (
        await joinMarket(a.token, "perp:HYPE")
      ).json<MarketGroupJoinResponse>();
      // 自动群默认频道慢速 5 秒（ADR-0282 §2）：本用例只测预览，关掉慢速与限速。
      await relaxGroupRules(groupId);
      const defaultChannelId = (await groupView(a, groupId)).channels[0]!.channelId;
      const { socket } = await connectGroup(a, groupId, { watch: defaultChannelId });
      for (const body of ["one", "two", "three", "four"])
        expect(await sendGroupText(socket, defaultChannelId, body)).toMatchObject({ ok: true });
      socket.close();

      const preview = await marketGroup("perp:HYPE");
      clock.advance(5_001);
      const fresh = await marketGroup("perp:HYPE");
      expect(fresh).toEqual(preview);
      expect((preview.messages ?? []).map((message) => message.body)).toEqual([
        "two",
        "three",
        "four",
      ]);
      expect((preview.messages ?? []).map((message) => message.seq)).toEqual([3, 4, 5]);
      expect(preview.messages?.[0]).toMatchObject({ senderId: a.userId, role: "member" });
      // 群规是 seq 1 的系统消息，不进预览；headSeq 仍是默认频道的最新序号。
      expect(preview.headSeq).toBe(5);
      expect(typeof preview.onlineCount).toBe("number");
    },
    TIMEOUT_MS,
  );

  it(
    "被封禁者在预览上点加入被拒（BANNED）",
    async () => {
      const a = await groupUser();
      const banned = await groupUser();
      const { groupId } = await (
        await joinMarket(a.token, "perp:HYPE")
      ).json<MarketGroupJoinResponse>();
      await execGroupSql(
        groupId,
        "INSERT INTO group_bans (user_id, banned_at, reason) VALUES (?, ?, ?)",
        banned.userId,
        new Date(clock.now()).toISOString(),
        "spam",
      );
      // 预览对封禁者照常可见（ADR-0284 §2：封禁只在群页执行）。
      expect(await marketGroup("perp:HYPE")).toMatchObject({ state: "active", groupId });
      const denied = await joinMarket(banned.token, "perp:HYPE");
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "BANNED" });
    },
    TIMEOUT_MS,
  );
});
