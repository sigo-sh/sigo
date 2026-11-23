/**
 * 公开群发现（SIGLA-2301，ADR-0284 §4 §5）在真 workerd + 真 SOCIAL_DB 上：
 * 群搜索的范围 / 前缀 / 排序、群目录三个分区与社区门槛、已加入标记、三个公开读接口按 IP 限流，
 * 以及批量市场群（≤ 20、无消息、按请求顺序）。
 */
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GroupDirectoryResponse, GroupSearchResponse } from "@sigla/social/server";

import { clock, permit, resetUsers } from "../users/testing/pairingTestKit";
import { resetGroupMarketUniverseCache } from "./groupMarketUniverse";
import { groupUser, resetGroups, resetSocial, social, type DmUser } from "./testing/groupTestKit";

const DAY_MS = 24 * 60 * 60 * 1000;

let user: DmUser;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

interface SeedGroup {
  readonly groupId: string;
  readonly name: string;
  readonly origin?: "asset" | "outcome" | "user";
  readonly visibility?: "public" | "private";
  readonly ownerId?: string | null;
  readonly memberCount?: number;
  readonly messages24h?: number;
  readonly createdAt?: string;
  readonly lastActiveAt?: string;
  readonly archivedAt?: string | null;
  readonly official?: boolean;
  readonly scam?: boolean;
  readonly impersonation?: boolean;
  readonly groupKey?: string | null;
  readonly nameKey?: string;
  readonly symbolKey?: string;
}

/** 直接写投影（群 DO 的写入端在 d1GroupProjections；发现读端只认这张表）。 */
async function seedDirectory(seed: SeedGroup): Promise<void> {
  const origin = seed.origin ?? "user";
  const name = seed.name;
  await env.SOCIAL_DB.prepare(
    `INSERT INTO group_directory (group_id, name, origin, visibility, owner_id, member_count,
       created_at, last_active_at, archived_at, group_key, official, messages_24h, name_key,
       symbol_key, scam, impersonation, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  )
    .bind(
      seed.groupId,
      name,
      origin,
      seed.visibility ?? "public",
      origin === "user" ? (seed.ownerId ?? user.userId) : null,
      seed.memberCount ?? 0,
      seed.createdAt ?? iso(clock.now() - 3 * DAY_MS),
      seed.lastActiveAt ?? iso(clock.now() - 60_000),
      seed.archivedAt ?? null,
      seed.groupKey ?? null,
      seed.official === true ? 1 : 0,
      seed.messages24h ?? 0,
      seed.nameKey ?? name.normalize("NFKC").toLowerCase(),
      seed.symbolKey ?? "",
      seed.scam === true ? 1 : 0,
      seed.impersonation === true ? 1 : 0,
    )
    .run();
}

async function join(member: DmUser, groupId: string): Promise<void> {
  await env.SOCIAL_DB.prepare(
    "INSERT INTO group_memberships (user_id, group_id, role, joined_at, version) VALUES (?, ?, 'member', ?, 1)",
  )
    .bind(member.userId, groupId, iso(clock.now()))
    .run();
}

function search(query: string, token?: string) {
  return social(`/groups/search?q=${encodeURIComponent(query)}`, "GET", undefined, token);
}

async function searchItems(query: string, token?: string) {
  const response = await search(query, token);
  expect(response.status).toBe(200);
  return (await response.json<GroupSearchResponse>()).items;
}

function directory(token?: string) {
  return social("/groups/directory", "GET", undefined, token);
}

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetUsers();
  await resetSocial();
  await resetGroups();
  resetGroupMarketUniverseCache();
  permit.limit.mockResolvedValue({ success: true });
  // HL `/info`：用户替身（链上 agent / 成交）照旧，市场元数据只给空集市——批量市场群用例只关心形状与顺序。
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as {
        type?: string;
      };
      if (body.type === "extraAgents" || body.type === "userFills") return Response.json([]);
      const empty: Record<string, unknown> = {
        perpDexs: [null],
        allPerpMetas: [{ universe: [], marginTables: [], collateralToken: 0 }],
        spotMeta: { tokens: [], universe: [] },
        outcomeMeta: { outcomes: [], questions: [] },
        outcomeTemplates: [],
        perpCategories: [],
      };
      return Response.json(empty[body.type ?? ""] ?? []);
    }),
  );
  user = await groupUser();
});

describe("群搜索（ADR-0284 §4）", () => {
  it("只搜已落地、公开、活着、无 scam / impersonation 的群；虚群 / 私密 / 归档 / 带标识都不进", async () => {
    await seedDirectory({
      groupId: "grp_btc",
      name: "BTC",
      origin: "asset",
      groupKey: "asset:BTC",
      symbolKey: "btc",
      nameKey: "btc",
      official: true,
      messages24h: 3,
    });
    await seedDirectory({
      groupId: "grp_private",
      name: "BTC private",
      visibility: "private",
      nameKey: "btc private",
    });
    await seedDirectory({
      groupId: "grp_archived",
      name: "BTC archived",
      archivedAt: iso(clock.now() - DAY_MS),
      nameKey: "btc archived",
    });
    await seedDirectory({
      groupId: "grp_scam",
      name: "BTC scam",
      scam: true,
      nameKey: "btc scam",
    });
    await seedDirectory({
      groupId: "grp_impersonation",
      name: "BTC official support",
      impersonation: true,
      nameKey: "btc official support",
    });
    // 虚群没有 D1 行：不存在于 group_directory。

    expect((await searchItems("btc")).map((row) => row.groupId)).toEqual(["grp_btc"]);
    // SIGLA-2319：投影群键，壳按它画币种头像。
    expect((await searchItems("btc"))[0]?.groupKey).toBe("asset:BTC");
  });

  it("群名整名前缀 / 每个词的前缀 / 绑定符号前缀都命中", async () => {
    await seedDirectory({
      groupId: "grp_btc",
      name: "BTC",
      origin: "asset",
      groupKey: "asset:BTC",
      symbolKey: "btc",
      nameKey: "btc",
    });
    await seedDirectory({
      groupId: "grp_hi",
      name: "HIP-3 equities",
      origin: "asset",
      groupKey: "asset:hip3:xyz:TSLA",
      symbolKey: "tsla xyz:tsla",
      nameKey: "hip-3 equities",
    });
    expect((await searchItems("tsl")).map((row) => row.groupId)).toEqual(["grp_hi"]);
    expect((await searchItems("equi")).map((row) => row.groupId)).toEqual(["grp_hi"]);
    expect((await searchItems("bt")).map((row) => row.groupId)).toEqual(["grp_btc"]);
  });

  it("排序：完全相等 → official → 近 24 小时消息数 → 成员数", async () => {
    await seedDirectory({
      groupId: "grp_exact",
      name: "bt",
      nameKey: "bt",
      official: false,
      messages24h: 0,
      memberCount: 1,
    });
    await seedDirectory({
      groupId: "grp_official",
      name: "btc official room",
      nameKey: "btc official room",
      official: true,
      messages24h: 0,
      memberCount: 1,
    });
    await seedDirectory({
      groupId: "grp_busy",
      name: "btc talk",
      nameKey: "btc talk",
      official: false,
      messages24h: 9,
      memberCount: 1,
    });
    await seedDirectory({
      groupId: "grp_popular",
      name: "btc lounge",
      nameKey: "btc lounge",
      official: false,
      messages24h: 1,
      memberCount: 500,
    });
    expect((await searchItems("bt")).map((row) => row.groupId)).toEqual([
      "grp_exact",
      "grp_official",
      "grp_busy",
      "grp_popular",
    ]);
  });

  it("少于 2 个字符 = 400 VALIDATION_ERROR", async () => {
    const response = await search("b");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "VALIDATION_ERROR" });
  });

  it("带会话时标「已加入」，未登录时 joined = false", async () => {
    await seedDirectory({ groupId: "grp_btc", name: "BTC", nameKey: "btc" });
    await join(user, "grp_btc");
    expect((await searchItems("btc"))[0]?.joined).toBe(false);
    const authed = await searchItems("btc", user.token);
    expect(authed[0]?.joined).toBe(true);
  });
});

describe("群目录（ADR-0284 §5）", () => {
  it("官方 = 带 official 的非自动群；热门 = 已落地自动群；社区过门槛", async () => {
    await seedDirectory({
      groupId: "grp_auto_hot",
      name: "BTC",
      origin: "asset",
      groupKey: "asset:BTC",
      official: true,
      messages24h: 12,
      memberCount: 3,
    });
    await seedDirectory({
      groupId: "grp_official",
      name: "Sigla announcements",
      official: true,
      messages24h: 4,
    });
    await seedDirectory({
      groupId: "grp_community",
      name: "Traders lounge",
      memberCount: 10,
      createdAt: iso(clock.now() - DAY_MS),
      messages24h: 7,
    });
    // 门槛内 / 外的三个邻居。
    await seedDirectory({
      groupId: "grp_too_small",
      name: "Small room",
      memberCount: 9,
      messages24h: 99,
    });
    await seedDirectory({
      groupId: "grp_too_new",
      name: "New room",
      memberCount: 20,
      createdAt: iso(clock.now() - DAY_MS + 1_000),
      messages24h: 99,
    });
    await seedDirectory({
      groupId: "grp_flagged",
      name: "Flagged room",
      memberCount: 20,
      impersonation: true,
      messages24h: 99,
    });
    await seedDirectory({
      groupId: "grp_archived",
      name: "Archived room",
      memberCount: 20,
      archivedAt: iso(clock.now() - DAY_MS),
      messages24h: 99,
    });

    const response = await directory();
    expect(response.status).toBe(200);
    const body = await response.json<GroupDirectoryResponse>();
    expect(body.official.map((row) => row.groupId)).toEqual(["grp_official"]);
    expect(body.hot.map((row) => row.groupId)).toEqual(["grp_auto_hot"]);
    expect(body.community.map((row) => row.groupId)).toEqual(["grp_community"]);
  });

  it("热门市场取近 24 小时消息数前 20，按数排；社区同序", async () => {
    for (let index = 0; index < 22; index += 1)
      await seedDirectory({
        groupId: `grp_auto_${String(index).padStart(2, "0")}`,
        name: `AUTO${index}`,
        origin: "asset",
        groupKey: `asset:AUTO${index}`,
        messages24h: index,
      });
    const response = await directory();
    const body = await response.json<GroupDirectoryResponse>();
    expect(body.hot).toHaveLength(20);
    expect(body.hot[0]?.groupId).toBe("grp_auto_21");
    expect(body.hot.at(-1)?.groupId).toBe("grp_auto_02");
  });

  it("已加入的群照常出现并标「已加入」", async () => {
    await seedDirectory({
      groupId: "grp_community",
      name: "Traders lounge",
      memberCount: 10,
    });
    await join(user, "grp_community");
    const response = await directory(user.token);
    const body = await response.json<GroupDirectoryResponse>();
    expect(body.community[0]).toMatchObject({ groupId: "grp_community", joined: true });
  });
});

describe("公开读接口按 IP 限流（ADR-0284）", () => {
  it("三个接口都过 USER_LIMIT_30 的 IP 桶", async () => {
    permit.limit.mockResolvedValue({ success: true });
    await search("btc");
    await directory();
    await social("/market-groups?markets=perp:BTC");
    const keys = (permit.limit.mock.calls as unknown as [{ key: string }][]).map(
      ([input]) => input.key,
    );
    expect(keys).toContain("group-search-ip:local");
    expect(keys).toContain("group-directory-ip:local");
    expect(keys).toContain("market-groups:local");

    permit.limit.mockImplementation((async ({ key }: { key: string }) => ({
      success: !key.startsWith("group-search-ip:"),
    })) as never);
    expect((await search("btc")).status).toBe(429);
  });
});

describe("批量市场群（ADR-0284 §5「我的市场」）", () => {
  it("一次超过 20 个 = 400；空列表 = 400", async () => {
    expect((await social("/market-groups?markets=")).status).toBe(400);
    const tooMany = Array.from({ length: 21 }, (_, index) => `perp:A${index}`).join(",");
    expect((await social(`/market-groups?markets=${encodeURIComponent(tooMany)}`)).status).toBe(
      400,
    );
  });

  it("响应不含消息，按请求顺序回，畸形引用丢弃", async () => {
    const response = await social(
      `/market-groups?markets=${encodeURIComponent("perp:BTC,not-a-market,outcome:900")}`,
    );
    expect(response.status).toBe(200);
    const body = await response.json<{ items: readonly Record<string, unknown>[] }>();
    expect(body.items.map((item) => item["market"])).toEqual(["perp:BTC", "outcome:900"]);
    for (const item of body.items) expect(item).not.toHaveProperty("messages");
  });
});
