/**
 * 市场的自动群（SIGLA-2298，ADR-0280），挂在 `/api/social/v1/market-groups`（`:market` = `perp:<coin>` /
 * `spot:<tokenId>` / `outcome:<outcomeId>`）：
 *
 *   GET  /:market        按市场找群（与身份无关）：virtual / active / archived / none
 *   POST /:market/join   加入；虚群首次加入即落地（幂等）
 *
 * 用例在 `@sigla/social/server`；资格判据经 perps / spot / outcome 三道 `/server` 门读（`groupMarketUniverse`）。
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  joinMarketGroupEndpoint,
  MARKET_GROUPS_API_BASE,
  MARKET_GROUPS_BATCH_MAX,
  marketGroupEndpoint,
  marketGroupsEndpoint,
} from "@sigla/social/contract";
import {
  MARKET_GROUP_PREVIEW_CACHE_SECONDS,
  parseGroupMarketRef,
  type MarketGroupResponse,
  type MarketGroupsResponse,
} from "@sigla/social/server";

import type { ServerEnv } from "../../bindings";
import { defaultEdgeCache } from "../../platform/cacheStorage";
import { userIp, userRateLimit } from "../users/userHttp";
import { groupValue } from "./groupRoutes";
import { actorOf, requireActor } from "./socialAuth";
import { socialServer } from "./socialServer";

export const marketGroupRoutes = new Hono<ServerEnv>();

const mount = { base: MARKET_GROUPS_API_BASE } as const;
const authed = { ...mount, before: requireActor } as const;

/**
 * 嵌入预览的边缘缓存 key（ADR-0284 §1）：整个响应与身份无关，按「市场 + 5 秒时间桶」缓存——
 * 热门币每个机房每 5 秒至多回源一次；新消息最多等一个桶就换一版，符合预览的信息粒度。
 * 时间桶进 key 而不是只靠 `cache-control`，测试与多机房都拿得到「桶一变即回源」的确定语义。
 */
export function marketGroupPreviewCacheKey(market: string, nowMs: number): string {
  const bucket = Math.floor(nowMs / (MARKET_GROUP_PREVIEW_CACHE_SECONDS * 1000));
  return `https://cache.sigla.invalid/social/market-group-preview/v1/${encodeURIComponent(market)}/${bucket}`;
}

mountEndpoint(
  marketGroupRoutes,
  marketGroupsEndpoint,
  async ({ markets: list }, c): Promise<MarketGroupsResponse> => {
    // 批量「我的市场」（ADR-0284 §5）：一次 ≤ 20 个，响应与身份无关（壳用自己的收件箱标「已加入」）。
    await userRateLimit(c.env.USER_LIMIT_30, `market-groups:${userIp(c.req.raw.headers)}`);
    const raw = list
      .split(",")
      .map((market) => market.trim())
      .filter((market) => market !== "");
    if (raw.length === 0 || raw.length > MARKET_GROUPS_BATCH_MAX)
      throw new HTTPException(400, { message: "INVALID_MARKETS" });
    // 畸形引用直接丢掉（与单市场接口的 state none 同一口径），不因一个坏值让整批失败。
    const markets = raw.filter((market) => parseGroupMarketRef(market) !== null);
    const cache = defaultEdgeCache();
    const key = `https://cache.sigla.invalid/social/market-groups-batch/v1/${Math.floor(
      c.get("nowMs") / (MARKET_GROUP_PREVIEW_CACHE_SECONDS * 1000),
    )}/${encodeURIComponent(markets.join(","))}`;
    if (cache !== undefined) {
      const hit = await cache.match(key);
      if (hit !== undefined) return hit.json();
    }
    const body = await socialServer(c).marketGroups.summaries(markets);
    if (cache !== undefined)
      await cache
        .put(
          key,
          new Response(JSON.stringify(body), {
            headers: { "cache-control": `public, max-age=${MARKET_GROUP_PREVIEW_CACHE_SECONDS}` },
          }),
        )
        .catch(() => undefined);
    return body;
  },
  mount,
);

mountEndpoint(
  marketGroupRoutes,
  marketGroupEndpoint,
  async ({ market }, c): Promise<MarketGroupResponse> => {
    // 响应与身份无关（ADR-0284 §1）：不读会话，按 IP 限流。
    await userRateLimit(c.env.USER_LIMIT_30, `market-group:${userIp(c.req.raw.headers)}`);
    const cache = defaultEdgeCache();
    const key = marketGroupPreviewCacheKey(market, c.get("nowMs"));
    if (cache !== undefined) {
      const hit = await cache.match(key);
      if (hit !== undefined) return hit.json();
    }
    const body = await socialServer(c).marketGroups.read(market);
    if (cache !== undefined)
      await cache
        .put(
          key,
          new Response(JSON.stringify(body), {
            headers: { "cache-control": `public, max-age=${MARKET_GROUP_PREVIEW_CACHE_SECONDS}` },
          }),
        )
        .catch(() => undefined);
    return body;
  },
  mount,
);

/** 加入；虚群首次加入即落地（幂等）。`:market` 原样交给用例解析（不合法 = GROUP_NOT_FOUND）。 */
mountEndpoint(
  marketGroupRoutes,
  joinMarketGroupEndpoint,
  async ({ market }, c) => {
    const actor = actorOf(c);
    return groupValue(await socialServer(c).marketGroups.join(actor, market, c.get("nowMs")));
  },
  authed,
);
