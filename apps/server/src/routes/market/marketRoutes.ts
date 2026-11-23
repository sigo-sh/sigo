/**
 * `/api/market/v1/*` —— 行情辅助读聚合面（SIGLA-429）。公开数据、零密钥、零身份、只读、边缘缓存。
 *
 * 与 `/api/prediction/v1/*` 并列的**第二个公开读面**，不寄生在 prediction 前缀下（D2）：它服务的是
 * HL 现货行情列，与 Polymarket 聚合没有任何共用取数。新面必须同时被 `middleware/cors` 的公开读前缀
 * 列表收进去——否则会落进 allowlist 门拿到 `Vary: Origin`，与共享缓存不能共存（ADR-0084 D5）。
 *
 * 为什么不在壳里直连 CoinGecko：浏览器直连第三方行情源 = CORS 不可控 + 逐用户打上游限流 + 没有缓存层，
 * 且违反「非 HL HTTP 走统一取数层」的约定。收在 Worker 里，全站共用一份边缘缓存条目。
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import { MARKET_API_BASE, spotMarketCapsEndpoint } from "@sigla/spot/contract";

import type { ServerEnv } from "../../bindings";
import { edgeCache } from "../../middleware/edgeCache";
import { ipRateLimit } from "../../middleware/ipRateLimit";

/**
 * 覆盖表的边缘缓存 TTL —— 与官方前端对 CoinGecko 的缓存时长同为 1h。
 * 市值是**日级**变化的慢数据，且只喂选择器那一列的显示，滞后一小时无感。
 */
const SPOT_MARKET_CAP_CACHE_SECONDS = 3_600;
/**
 * 过期后先发旧值再后台刷新的宽限。刻意远小于 TTL：AC 写的是「边缘缓存 1h」，SWR 与 TTL 等长
 * 会让边缘最长发出 2h 前的值。10 分钟够吸收上游抖动，又不把「1h」变成口径谎言。
 */
const SPOT_MARKET_CAP_SWR_SECONDS = 600;

/** 上游超时上限。选择器打开时才取，等不起长超时——超了就静默回落自算值。 */
const UPSTREAM_TIMEOUT_MS = 8_000;

const COINGECKO_SIMPLE_PRICE_URL = "https://api.coingecko.com/api/v3/simple/price";

/**
 * 🔴 CoinGecko **强制**要求一个具描述性的 `User-Agent`，缺了直接 403：
 * `{"status":{"error_code":403,"error_message":"Please add a descriptive User-Agent to your request..."}}`
 * （2026-09-06 实测：同一 URL 带任意非空 UA → 200，`-H "User-Agent;"` → 403）。
 *
 * Workers 运行时**不会**替我们补 UA，故必须自己发——漏发时这个端点恒 502，而壳侧对 502 是
 * 静默回落，整条覆盖链路会**无声死掉**（实测线上 `api.testnet.sigla.pro` 就是这个状态）。
 */
const COINGECKO_USER_AGENT = "Sigla/1.0 (+https://sigla.pro)";

/**
 * 官方 CoinSelector 硬编码的 13 项覆盖名单（CoinGecko id → HL 现货 base symbol）。
 *
 * **顺序与内容照抄官方 bundle**（`app.hyperliquid.xyz` `CoinSelector.provider-DaPIEVCZ.js`，2026-08-29）。
 * 名单**只住服务端**：壳不认识 CoinGecko id，它只按 base symbol 查表 ⇒ 名单变动不需要发新壳。
 * 刻意不做动态化 / 可配置化——官方就是硬编码 13 项（SIGLA-429 out of scope）。
 */
const COINGECKO_ID_TO_BASE: ReadonlyMap<string, string> = new Map([
  ["bitcoin", "BTC"],
  ["ethereum", "ETH"],
  ["solana", "SOL"],
  ["fartcoin", "FARTCOIN"],
  ["pump-fun", "PUMP"],
  ["bonk", "BONK"],
  ["plasma", "XPL"],
  ["doublezero", "2Z"],
  ["monad", "MON"],
  ["ethena", "ENA"],
  ["zcash", "ZEC"],
  ["avalanche-2", "AVAX"],
  ["the-black-bull", "ANSEM"],
]);

/** 上游 CoinGecko 挂了 = 502（我们是代理方，不是调用方的错）。502 不带 `public` ⇒ `edgeCache` 不收。 */
function upstreamUnavailable(): HTTPException {
  return new HTTPException(502, { message: "upstream unavailable" });
}

function upstreamUrl(): string {
  const url = new URL(COINGECKO_SIMPLE_PRICE_URL);
  url.searchParams.set("ids", [...COINGECKO_ID_TO_BASE.keys()].join(","));
  url.searchParams.set("vs_currencies", "usd");
  url.searchParams.set("include_market_cap", "true");
  return url.toString();
}

/**
 * 上游响应 → base symbol 表。
 *
 * 🔴 **缺 `usd_market_cap` 的条目直接丢弃，绝不写 0**：0 会被壳当成一个「有覆盖值」的真值用掉
 * （覆盖优先级最高），整列显示成 `$0`——比没有覆盖值坏得多。名单外的 id 即便上游多回也不透出。
 */
function projectMarketCaps(body: unknown): Record<string, string> {
  const marketCaps: Record<string, string> = {};
  if (typeof body !== "object" || body === null) return marketCaps;
  const entries = body as Record<string, unknown>;

  for (const [id, base] of COINGECKO_ID_TO_BASE) {
    const entry = entries[id];
    if (typeof entry !== "object" || entry === null) continue;
    const raw = (entry as Record<string, unknown>)["usd_market_cap"];
    // `> 0` 同时挡住 NaN / Infinity / 0 / 负值：这一列没有「市值为 0」的合法语义。
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) continue;
    marketCaps[base] = String(raw);
  }
  return marketCaps;
}

/**
 * 边缘缓存 SWR 头。头的形状是**契约**：`middleware/edgeCache` 只收「200 + `public` + 无 `Vary`」，
 * 少一样这一小时的共享缓存就整条不存在（且没有任何报错）。
 *
 * 与 `routes/prediction` 的 `surfaceResponse` 同形而不共用：那份的 TTL/SWR 语义整套绑在 Polymarket
 * 聚合上（ADR-0072/0084 的窗口滞后论证）。等第三个公开读面出现、形状仍然一致时，再上提到 `http.ts`
 * ——现在提取＝拿两个样本定接口。
 */
const MARKET_CAPS_CACHE_CONTROL = `public, max-age=${SPOT_MARKET_CAP_CACHE_SECONDS}, stale-while-revalidate=${SPOT_MARKET_CAP_SWR_SECONDS}`;

export const marketRoutes = new Hono<ServerEnv>();

/**
 * `GET /api/market/v1/spot-market-caps` —— 现货 Market Cap 列的官方覆盖值（SIGLA-429）。
 *
 * 零身份：不读 `Authorization` / cookie、不挂会话门、不因调用方而变 ⇒ 一份响应服务所有人，
 * 这正是它能进共享边缘缓存的前提。
 *
 * 上游挂了一律 502（我们是代理方）：502 不带 `public` ⇒ `edgeCache` 不收 ⇒ 抖动不会被钉进
 * 这个 colo 的缓存一小时。壳侧对失败静默回落自算值。
 */
// 守卫链（限流 → 边缘缓存）先于契约挂载的方法门 / 入参校验；`edgeCache` 只缓 GET，非 GET 直接落到 405。
marketRoutes.use(spotMarketCapsEndpoint.path.slice(MARKET_API_BASE.length), ipRateLimit, edgeCache);
mountEndpoint(
  marketRoutes,
  spotMarketCapsEndpoint,
  async (_input, c) => {
    // 未配 = keyless 公共档（D1）。配了才发 demo key 头——不预先注册 secret。
    const apiKey = c.env.COINGECKO_API_KEY?.trim();
    try {
      const upstream = await fetch(upstreamUrl(), {
        headers: {
          accept: "application/json",
          "user-agent": COINGECKO_USER_AGENT,
          ...(apiKey ? { "x-cg-demo-api-key": apiKey } : {}),
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!upstream.ok) throw upstreamUnavailable();
      const marketCaps = projectMarketCaps(await upstream.json());
      c.header("cache-control", MARKET_CAPS_CACHE_CONTROL);
      return { marketCaps };
    } catch {
      // 超时 / 网络错 / JSON 解析失败共用这一条出口——对壳来说它们是同一件事：这轮没有覆盖值。
      throw upstreamUnavailable();
    }
  },
  { base: MARKET_API_BASE },
);
