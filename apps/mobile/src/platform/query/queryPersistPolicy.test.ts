// 策略层单测（SIGLA-715）——allowlist / 原语 key 闸 / mutation 闸 / buster 三段。
//
// 用真 `QueryClient` 造 `Query` 实例而不是手搓假对象：`shouldDehydrateQuery` 读的是
// `query.state.status` / `query.state.data` / `query.queryKey` 三处真实字段，假对象一旦与上游
// 结构漂移，测试会继续绿而生产已经错了。
import { QueryClient, type Query } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import {
  buildQueryPersistBuster,
  createShouldDehydrateQuery,
  PERSISTED_QUERY_KEY_PREFIXES,
  shouldDehydrateMutation,
  shouldDehydrateQuery,
} from "./queryPersistPolicy";

/** 一条余额载荷的样子（形状取自 HL clearinghouseState 的展示子集，够用即可）。 */
const ACCOUNT_BALANCE_DATA = {
  accountValue: "12345.67",
  withdrawable: "8000.00",
  positions: [{ coin: "BTC", szi: "0.5", unrealizedPnl: "-42.1" }],
};

function seedQuery(queryKey: readonly unknown[], data: unknown): Query {
  const queryClient = new QueryClient();
  queryClient.setQueryData(queryKey, data);
  const query = queryClient.getQueryCache().find({ queryKey });
  if (query === undefined) throw new Error("seedQuery: 没在 cache 里找到刚写进去的 query");
  return query;
}

describe("shouldDehydrateQuery 的 allowlist", () => {
  it("放行 asset logo manifest（纯 DTO 的公共慢变读）", () => {
    expect(shouldDehydrateQuery(seedQuery(["asset-logo-manifest", 1], { schemaVersion: 1 }))).toBe(
      true,
    );
  });

  it("放行 staking validators（无地址维度，全字段原语）", () => {
    expect(shouldDehydrateQuery(seedQuery(["staking", "validators"], []))).toBe(true);
  });

  it.each([
    ["perps", "multiverse"],
    ["perps", "perpCategories"],
    ["perps", "perpAnnotations"],
    ["spot", "markets"],
  ])("放行 %s/%s（SIGLA-749：network key + wire DTO）", (context, read) => {
    expect(shouldDehydrateQuery(seedQuery([context, read, "testnet"], { dexes: [] }))).toBe(true);
  });

  it("放行 outcome/meta（SIGLA-1153：慢变 meta DTO，network key）", () => {
    expect(
      shouldDehydrateQuery(
        seedQuery(["outcome", "meta", "testnet"], { meta: {}, templates: [], perpCategories: [] }),
      ),
    ).toBe(true);
  });

  it("🔒 outcome 实时市场数据不落盘（allMids / 资产 ctx 是价格不是 meta，过不了「慢变」关）", () => {
    expect(
      shouldDehydrateQuery(
        seedQuery(["outcome", "marketData", "testnet"], { mids: { "#10": "0.4" }, assetCtxs: [] }),
      ),
    ).toBe(false);
  });

  it("🔒 旧的合并 key outcome/universe 已退役，不再落盘", () => {
    expect(shouldDehydrateQuery(seedQuery(["outcome", "universe", "testnet"], {}))).toBe(false);
  });

  it("🔒 账户金融态不落盘：portfolio 历史（key 全原语，只被白名单挡住）", () => {
    expect(
      shouldDehydrateQuery(seedQuery(["portfolio", "history", "0xabc"], ACCOUNT_BALANCE_DATA)),
    ).toBe(false);
  });

  it("🔒 账户金融态不落盘：spot 余额", () => {
    expect(
      shouldDehydrateQuery(
        seedQuery(["spot", "lending-account-state", "0xabc"], ACCOUNT_BALANCE_DATA),
      ),
    ).toBe(false);
  });

  it("🔒 未登记的读一律不落盘（denylist 的失败模式在这里不成立）", () => {
    expect(shouldDehydrateQuery(seedQuery(["brand-new-read", "v1"], { anything: 1 }))).toBe(false);
  });

  it("🔒 本人资料与会话读不落盘（SIGLA-1631：资料只在本次 App 内存里）", () => {
    expect(
      shouldDehydrateQuery(
        seedQuery(["users", "me", "testnet", "0xabc", "user-1"], {
          userId: "user-1",
          username: "alice",
          walletAddress: "0xabc",
        }),
      ),
    ).toBe(false);
  });

  it("前缀匹配是「开头」而不是「相等」：同前缀的更长 key 一并放行", () => {
    expect(shouldDehydrateQuery(seedQuery(["staking", "validators", "extra"], []))).toBe(true);
  });

  it("同名前缀的兄弟 key 不被误放行", () => {
    expect(shouldDehydrateQuery(seedQuery(["staking", "overview", "0xabc"], {}))).toBe(false);
  });
});

describe("🔴 反证：断言真的量在 allowlist 上", () => {
  it("把账户读临时加进白名单 ⇒ 同一条 query 变成「准落盘」", () => {
    const permissive = createShouldDehydrateQuery([
      ...PERSISTED_QUERY_KEY_PREFIXES,
      ["portfolio", "history"],
    ]);
    const query = seedQuery(["portfolio", "history", "0xabc"], ACCOUNT_BALANCE_DATA);

    // 同一条 query：生产白名单下不落盘，放宽白名单后落盘 ⇒ 上面那组断言量的确实是白名单，
    // 不是成功态 / 原语闸 / 数据形状里的某个别的东西顺手挡下的。
    expect(shouldDehydrateQuery(query)).toBe(false);
    expect(permissive(query)).toBe(true);
  });
});

describe("shouldDehydrateQuery 的非-allowlist 闸", () => {
  it("🔴 key 里带对象实例的一律不落盘（hashKey 对纯对象排键、对实例不排，恢复必不命中）", () => {
    const repositoryLike = { getPerpDexMultiverse: () => undefined };
    expect(shouldDehydrateQuery(seedQuery(["staking", "validators", repositoryLike], []))).toBe(
      false,
    );
  });

  it("未成功的 query 不落盘（React Query 默认实现被整个替换，成功态判据得自己补回来）", () => {
    const queryClient = new QueryClient();
    queryClient.getQueryCache().build(queryClient, { queryKey: ["staking", "validators"] });
    const query = queryClient.getQueryCache().find({ queryKey: ["staking", "validators"] });
    if (query === undefined) throw new Error("没在 cache 里找到刚 build 出来的 query");

    expect(query.state.status).toBe("pending");
    expect(shouldDehydrateQuery(query)).toBe(false);
  });
});

describe("shouldDehydrateMutation", () => {
  it("🔴 mutation 一条都不落盘（下单 / 撤单 / 转账不得跨进程重启补发）", () => {
    expect(shouldDehydrateMutation()).toBe(false);
  });
});

describe("buildQueryPersistBuster", () => {
  const base = { appVersion: "1.2.0", buildVersion: "42", network: "testnet" } as const;

  it("🔒 换网即换 buster（mainnet / testnet 缓存不得互串，SIGLA-712）", () => {
    expect(buildQueryPersistBuster(base)).not.toBe(
      buildQueryPersistBuster({ ...base, network: "mainnet" }),
    );
  });

  it("换 app version 即换 buster", () => {
    expect(buildQueryPersistBuster(base)).not.toBe(
      buildQueryPersistBuster({ ...base, appVersion: "1.3.0" }),
    );
  });

  it("换 build number 即换 buster（同 version 的两次构建也要作废）", () => {
    expect(buildQueryPersistBuster(base)).not.toBe(
      buildQueryPersistBuster({ ...base, buildVersion: "43" }),
    );
  });

  it("原生版本读不到时降级成 unknown，而不是产出两段不同的 undefined 串", () => {
    expect(
      buildQueryPersistBuster({ appVersion: null, buildVersion: null, network: "testnet" }),
    ).toBe(buildQueryPersistBuster({ appVersion: null, buildVersion: null, network: "testnet" }));
    expect(
      buildQueryPersistBuster({ appVersion: null, buildVersion: null, network: "testnet" }),
    ).toContain("unknown");
  });

  it("同一组输入恒等（buster 不得带随机 / 时间成分，否则每次冷启都整库作废）", () => {
    expect(buildQueryPersistBuster(base)).toBe(buildQueryPersistBuster({ ...base }));
  });
});
