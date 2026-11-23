import { beforeEach, describe, expect, it } from "vitest";

import { BUILT_IN_AUTO_GROUP_TEMPLATES } from "../../domain/group/autoGroupTemplate";
import type { GroupMarketUniverse } from "../../domain/group/groupMarketBinding";
import { COMMUNITY_TERMS_VERSION, DEFAULT_SOCIAL_SETTINGS } from "../../domain/socialSettings";
import { createFakeGroupHost, type FakeGroupHost } from "../../testing/fakeGroupHost";
import {
  createFakeSocialStanding,
  type FakeSocialStanding,
} from "../../testing/fakeSocialStanding";
import { createGroupEntry } from "./entry/groupEntry";
import { createGroupViewPresenter } from "./entry/groupViewPresenter";
import {
  createMarketGroups,
  type AutoGroupRegistry,
  type MarketGroupsService,
} from "./marketGroupEntry";

const NOW = "2026-11-17T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY_MS = 24 * 60 * 60 * 1000;

const UNIVERSE: GroupMarketUniverse = {
  perps: [
    { coin: "BTC", tradable: true },
    { coin: "OLD", tradable: false },
  ],
  spotTokens: [],
  outcomes: [],
};

let standing: FakeSocialStanding;
let groups: FakeGroupHost;
let markets: MarketGroupsService;
/** 群键 → groupId；市场 → 群键。 */
let claimed: Map<string, string>;
let bindings: Map<string, string>;
let ulid = 0;

function seedUser(userId: string, options: { readonly suspended?: boolean } = {}) {
  standing.users.set(userId, {
    createdAt: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    walletAddress: `0x${userId}`,
    username: userId,
    usernameAcquiredAt: null,
    badge: "none",
  });
  standing.settings.set(userId, {
    ...DEFAULT_SOCIAL_SETTINGS,
    userId,
    communityTermsAcceptedAt: NOW,
    communityTermsVersion: COMMUNITY_TERMS_VERSION,
    ...(options.suspended === true ? { socialSuspendedAt: NOW, socialSuspendedUntil: null } : {}),
  });
}

const registry: AutoGroupRegistry = {
  activeBinding: (market) => Promise.resolve(bindings.get(market) ?? null),
  groupIdOf: (groupKey) => Promise.resolve(claimed.get(groupKey) ?? null),
  claim: (input) => {
    if (!claimed.has(input.groupKey)) claimed.set(input.groupKey, input.groupId);
    return Promise.resolve(claimed.get(input.groupKey)!);
  },
  bind: (groupKey, refs) => {
    for (const ref of refs) if (!bindings.has(ref)) bindings.set(ref, groupKey);
    return Promise.resolve();
  },
};

beforeEach(() => {
  ulid = 0;
  standing = createFakeSocialStanding({ nowMs: NOW_MS });
  groups = createFakeGroupHost({ nowMs: NOW_MS });
  claimed = new Map();
  bindings = new Map();
  const newUlid = () => `01KS1G1A${String(++ulid).padStart(18, "0")}`;
  const isNamed = (userId: string) => Promise.resolve(standing.users.has(userId));
  const entry = createGroupEntry({
    users: { isNamed },
    host: groups.host,
    standing: standing.standing,
    newUlid,
    ticketSecret: () => "s".repeat(32),
    presenter: createGroupViewPresenter({
      templates: (kind) => Promise.resolve(BUILT_IN_AUTO_GROUP_TEMPLATES[kind]),
      boundMarkets: () => Promise.resolve([]),
      appeals: { findAppealsByDispositions: () => Promise.resolve([]) },
      standing: standing.standing,
    }),
  });
  markets = createMarketGroups({
    users: { isNamed },
    host: groups.host,
    snapshotOf: (userId, nowMs) => entry.snapshotOf(userId, nowMs),
    newUlid,
    registry: () => registry,
    template: (kind) => Promise.resolve(BUILT_IN_AUTO_GROUP_TEMPLATES[kind]),
    universe: () => Promise.resolve(UNIVERSE),
  });
});

describe("createMarketGroups", () => {
  it("可交易市场先是虚群；首次加入即落地并写绑定，再读是 active", async () => {
    expect(await markets.read("perp:BTC")).toMatchObject({ state: "virtual", name: "BTC" });
    seedUser("alice");
    const joined = await markets.join("alice", "perp:BTC", NOW_MS);
    expect(joined).toMatchObject({ ok: true, value: { materialized: true, role: "member" } });
    expect(bindings.get("perp:BTC")).toBe("asset:BTC");
    expect(await markets.read("perp:BTC")).toMatchObject({ state: "active", memberCount: 1 });
    const again = await markets.join("alice", "perp:BTC", NOW_MS);
    expect(again).toMatchObject({ ok: true, value: { materialized: false } });
  });

  it("未设用户名 ⇒ USERNAME_REQUIRED；撤权中 ⇒ SOCIAL_SUSPENDED；都不落地", async () => {
    expect(await markets.join("anon", "perp:BTC", NOW_MS)).toEqual({
      ok: false,
      error: "USERNAME_REQUIRED",
    });
    seedUser("banned", { suspended: true });
    expect(await markets.join("banned", "perp:BTC", NOW_MS)).toEqual({
      ok: false,
      error: "SOCIAL_SUSPENDED",
    });
    expect(groups.calls.some((call) => call.method === "materialize")).toBe(false);
  });

  it("不可交易 / 畸形市场没有群：读 none，加入 GROUP_NOT_FOUND", async () => {
    seedUser("alice");
    expect(await markets.read("perp:OLD")).toMatchObject({ state: "none" });
    expect(await markets.read("nonsense")).toMatchObject({ state: "none" });
    expect(await markets.join("alice", "perp:OLD", NOW_MS)).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
  });

  it("批量按请求顺序回", async () => {
    expect(await markets.summaries(["perp:OLD", "perp:BTC"])).toMatchObject({
      items: [
        { market: "perp:OLD", state: "none" },
        { market: "perp:BTC", state: "virtual" },
      ],
    });
  });

  it("运营落地：元数据解析得到 → 落地不加成员；已落地原样回；解析不到 ⇒ GROUP_NOT_FOUND", async () => {
    const landed = await markets.materializeByKey("asset:BTC", NOW_MS);
    expect(landed).toMatchObject({ ok: true, value: { materialized: true } });
    expect(groups.calls.some((call) => call.method === "join")).toBe(false);
    expect(await markets.materializeByKey("asset:BTC", NOW_MS)).toEqual({
      ok: true,
      value: { groupId: landed.ok ? landed.value.groupId : "", materialized: false },
    });
    expect(await markets.materializeByKey("asset:NOPE", NOW_MS)).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
  });

  it("改绑落地：元数据解析不到的群键按群键本身落地；群键不合法 ⇒ GROUP_NOT_FOUND", async () => {
    const landed = await markets.landForOps("asset:NOPE", NOW_MS);
    expect(landed.ok).toBe(true);
    expect(claimed.get("asset:NOPE")).toBe(landed.ok ? landed.value : null);
    expect(await markets.landForOps("bogus", NOW_MS)).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
  });
});
