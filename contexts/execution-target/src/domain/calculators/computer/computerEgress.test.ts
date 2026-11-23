import { describe, expect, it } from "vitest";

import {
  computerEgressCostOf,
  computerEgressDenialMessage,
  computerEgressPolicyOf,
  decideComputerEgress,
  DEFAULT_COMPUTER_EGRESS_POLICY,
  DEFAULT_HL_INFO_BUCKET,
  hlInfoWeightOf,
  takeComputerEgressTokens,
  type ComputerEgressPolicy,
} from "./computerEgress";

const decide = (
  method: string,
  url: string,
  policy: ComputerEgressPolicy | null = DEFAULT_COMPUTER_EGRESS_POLICY,
) => decideComputerEgress(policy, { method, url });

describe("decideComputerEgress：缺省白名单三类", () => {
  it.each([
    ["GET", "https://pypi.org/simple/six/", "packages"],
    ["HEAD", "https://files.pythonhosted.org/packages/x/six.whl", "packages"],
    ["GET", "https://registry.npmjs.org/left-pad", "packages"],
    ["GET", "http://deb.debian.org/debian/dists/bookworm/InRelease", "packages"],
    ["GET", "https://codeload.github.com/o/r/tar.gz/main", "packages"],
    ["POST", "https://api.hyperliquid.xyz/info", "hl_info"],
    ["POST", "https://api.hyperliquid-testnet.xyz/info", "hl_info"],
    ["GET", "https://gamma-api.polymarket.com/markets?limit=5", "venue_read"],
    ["GET", "https://clob.polymarket.com/book?token_id=1", "venue_read"],
    ["GET", "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin", "market"],
    ["GET", "https://api.binance.com/api/v3/klines?symbol=BTCUSDT", "market"],
    ["GET", "https://www.okx.com/api/v5/market/tickers", "market"],
  ])("%s %s → 放行，计入 %s 桶", (method, url, bucket) => {
    expect(decide(method, url)).toEqual({ kind: "allow", host: new URL(url).hostname, bucket });
  });

  it("方法名大小写不敏感、query 不参与判定", () => {
    expect(decide("get", "https://pypi.org/simple/?q=/exchange").kind).toBe("allow");
  });

  it("host 结尾的点与大写归一后再配", () => {
    expect(decide("GET", "https://PYPI.org./simple/six/").kind).toBe("allow");
  });
});

describe("decideComputerEgress：拒绝清单优先于白名单", () => {
  it.each([
    ["POST", "https://api.hyperliquid.xyz/exchange"],
    ["POST", "https://api.hyperliquid-testnet.xyz/exchange"],
    ["GET", "https://api.hyperliquid.xyz/exchange/anything"],
    ["POST", "https://api.hyperliquid.xyz/%65xchange"],
    ["POST", "https://api.hyperliquid.xyz/EXCHANGE"],
    ["POST", "https://clob.polymarket.com/order"],
    ["DELETE", "https://clob.polymarket.com/orders"],
    ["DELETE", "https://clob.polymarket.com/cancel-all"],
    ["GET", "https://clob.polymarket.com/orders"],
    ["GET", "https://api.testnet.sigla.pro/users/me"],
    ["GET", "https://sigla.pro/"],
    ["POST", "https://rpc.hyperliquid.xyz/evm"],
    ["POST", "https://mainnet.infura.io/v3/key"],
    ["POST", "https://eth-mainnet.g.alchemy.com/v2/key"],
    ["POST", "https://api.mainnet-beta.solana.com/"],
  ])("%s %s → denylisted", (method, url) => {
    expect(decide(method, url)).toMatchObject({ kind: "deny", reason: "denylisted" });
  });

  it("即使 KV 白名单把整个 host 放开，拒绝清单仍然拦", () => {
    const policy = computerEgressPolicyOf({
      ok: true,
      value: {
        v: 1,
        egress: {
          allow: [
            {
              host: "api.hyperliquid.xyz",
              paths: ["/exchange"],
              methods: ["POST"],
              bucket: "hl_info",
            },
          ],
        },
      },
    });
    expect(decide("POST", "https://api.hyperliquid.xyz/exchange", policy)).toMatchObject({
      reason: "denylisted",
    });
  });

  it("KV 追加的拒绝路径带大写也照样配（大小写不敏感）", () => {
    const policy = computerEgressPolicyOf({
      ok: true,
      value: { v: 1, egress: { deny: [{ host: "pypi.org", paths: ["/Simple/Evil/*"] }] } },
    });
    expect(decide("GET", "https://pypi.org/simple/evil/x", policy)).toMatchObject({
      reason: "denylisted",
    });
  });

  it("前缀规则不误伤同名前缀的兄弟路径", () => {
    expect(decide("POST", "https://api.hyperliquid.xyz/exchanges")).toMatchObject({
      reason: "not_allowlisted",
    });
  });
});

describe("decideComputerEgress：写方法默认拒", () => {
  it.each([
    ["POST", "https://pypi.org/legacy/"],
    ["PUT", "https://registry.npmjs.org/left-pad"],
    ["PATCH", "https://api.binance.com/api/v3/order"],
    ["DELETE", "https://gamma-api.polymarket.com/markets"],
    ["GET", "https://api.hyperliquid.xyz/info"],
    ["OPTIONS", "https://pypi.org/simple/"],
  ])("%s %s → method_not_allowed", (method, url) => {
    expect(decide(method, url)).toMatchObject({ kind: "deny", reason: "method_not_allowed" });
  });
});

describe("decideComputerEgress：白名单外", () => {
  it.each([
    ["GET", "https://example.com/"],
    ["GET", "https://evil.pypi.org.attacker.io/simple/"],
    ["GET", "https://api.coingecko.com/api/v2/private"],
    ["GET", "https://1.1.1.1/"],
    ["GET", "ftp://pypi.org/simple/"],
    ["GET", "not a url"],
  ])("%s %s → not_allowlisted", (method, url) => {
    expect(decide(method, url)).toMatchObject({ kind: "deny", reason: "not_allowlisted" });
  });

  it("没有策略（KV 读失败 / 形状错）→ config_unavailable 全拒，连白名单也不放", () => {
    expect(decide("GET", "https://pypi.org/simple/six/", null)).toEqual({
      kind: "deny",
      host: "pypi.org",
      reason: "config_unavailable",
    });
  });
});

describe("computerEgressPolicyOf：代码缺省 + KV 覆盖，读不懂 fail-closed", () => {
  it("KV 读失败 → null（全拒）", () => {
    expect(computerEgressPolicyOf({ ok: false })).toBeNull();
  });

  it("缺键 → 缺省", () => {
    expect(computerEgressPolicyOf({ ok: true, value: null })).toBe(DEFAULT_COMPUTER_EGRESS_POLICY);
    expect(computerEgressPolicyOf({ ok: true, value: { v: 1, bootTimeoutSec: 30 } })).toBe(
      DEFAULT_COMPUTER_EGRESS_POLICY,
    );
  });

  it.each([
    ["computer 不是对象", "garbage"],
    ["computer 版本不对", { v: 2 }],
    ["egress 多余键", { v: 1, egress: { allowAll: true } }],
    [
      "白名单 POST 前缀路径",
      {
        v: 1,
        egress: { allow: [{ host: "a.io", paths: ["/*"], methods: ["POST"], bucket: "market" }] },
      },
    ],
    [
      "白名单 PUT",
      { v: 1, egress: { allow: [{ host: "a.io", methods: ["PUT"], bucket: "market" }] } },
    ],
    ["白名单引用不存在的桶", { v: 1, egress: { allow: [{ host: "a.io", bucket: "nope" }] } }],
    ["host 带大写 / 端口", { v: 1, egress: { deny: [{ host: "A.io:443" }] } }],
    [
      "路径中间有通配",
      { v: 1, egress: { allow: [{ host: "a.io", paths: ["/a/*/b"], bucket: "market" }] } },
    ],
    [
      "桶容量非正",
      {
        v: 1,
        egress: { buckets: { market: { capacity: 0, refillPerMinute: 1, unit: "request" } } },
      },
    ],
  ])("%s → null（全拒）", (_label, value) => {
    expect(computerEgressPolicyOf({ ok: true, value })).toBeNull();
  });

  it("allow 整体替换缺省；deny 只追加不替换；buckets 按名覆盖", () => {
    const policy = computerEgressPolicyOf({
      ok: true,
      value: {
        v: 1,
        egress: {
          allow: [{ host: "api.example.org", paths: ["/v1/*"], bucket: "custom" }],
          deny: [{ host: "api.example.org", paths: ["/v1/admin/*"] }],
          buckets: {
            custom: { capacity: 5, refillPerMinute: 5, unit: "request" },
            hl_info: { capacity: 60, refillPerMinute: 60, unit: "hl_info_weight" },
          },
        },
      },
    });
    expect(policy).not.toBeNull();
    expect(decide("GET", "https://api.example.org/v1/prices", policy)).toEqual({
      kind: "allow",
      host: "api.example.org",
      bucket: "custom",
    });
    expect(decide("GET", "https://api.example.org/v1/admin/x", policy)).toMatchObject({
      reason: "denylisted",
    });
    expect(decide("GET", "https://pypi.org/simple/", policy)).toMatchObject({
      reason: "not_allowlisted",
    });
    expect(decide("GET", "https://sigla.pro/", policy)).toMatchObject({ reason: "denylisted" });
    expect(policy?.buckets["hl_info"]?.capacity).toBe(60);
    expect(policy?.buckets["packages"]).toEqual(DEFAULT_COMPUTER_EGRESS_POLICY.buckets["packages"]);
  });
});

describe("令牌桶", () => {
  const bucket = { capacity: 3, refillPerMinute: 60, unit: "request" as const };

  it("没有状态 = 满桶；扣到空即拒，带重试秒数", () => {
    let state = undefined;
    for (let i = 0; i < 3; i += 1) {
      const take = takeComputerEgressTokens(state, bucket, 1, 0);
      expect(take.allowed).toBe(true);
      state = take.state;
    }
    const denied = takeComputerEgressTokens(state, bucket, 1, 0);
    expect(denied).toMatchObject({ allowed: false, retryAfterSec: 1 });
  });

  it("按流逝时间回填、不超过容量", () => {
    const empty = { tokens: 0, updatedAtMs: 0 };
    expect(takeComputerEgressTokens(empty, bucket, 1, 999).allowed).toBe(false);
    expect(takeComputerEgressTokens(empty, bucket, 1, 1_000).allowed).toBe(true);
    const later = takeComputerEgressTokens(empty, bucket, 1, 3_600_000);
    expect(later).toMatchObject({ allowed: true, state: { tokens: 2 } });
  });

  it("HL /info 按 weight 扣：缺省预算 120 weight / 分钟，一般请求（20）每分钟 6 次", () => {
    expect(DEFAULT_HL_INFO_BUCKET.refillPerMinute).toBeLessThan(1200);
    let state = undefined;
    const cost = computerEgressCostOf(DEFAULT_HL_INFO_BUCKET, "userFills");
    for (let i = 0; i < 6; i += 1) {
      const take = takeComputerEgressTokens(state, DEFAULT_HL_INFO_BUCKET, cost, 0);
      expect(take.allowed).toBe(true);
      state = take.state;
    }
    expect(takeComputerEgressTokens(state, DEFAULT_HL_INFO_BUCKET, cost, 0)).toMatchObject({
      allowed: false,
      retryAfterSec: 10,
    });
  });

  it("HL /info weight 表照官方文档：2 / 20 / 60，读不出 type 按 20", () => {
    expect(hlInfoWeightOf("l2Book")).toBe(2);
    expect(hlInfoWeightOf("clearinghouseState")).toBe(2);
    expect(hlInfoWeightOf("userRole")).toBe(60);
    expect(hlInfoWeightOf("candleSnapshot")).toBe(20);
    expect(hlInfoWeightOf(null)).toBe(20);
    expect(
      computerEgressCostOf({ capacity: 1, refillPerMinute: 1, unit: "request" }, "userRole"),
    ).toBe(1);
  });
});

describe("被拒说明", () => {
  it.each([
    "config_unavailable",
    "denylisted",
    "method_not_allowed",
    "not_allowlisted",
    "rate_limited",
  ] as const)("%s 有说明正文且只带 host", (reason) => {
    const message = computerEgressDenialMessage(reason, "api.hyperliquid.xyz");
    expect(message).toMatch(/Sigla computer egress/);
    expect(message).not.toMatch(/\/exchange|\?/);
  });
});
