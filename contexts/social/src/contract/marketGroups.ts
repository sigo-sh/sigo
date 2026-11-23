import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { groupRoleSchema, MARKET_GROUPS_API_BASE } from "./base";
import { GROUP_HTTP_ERRORS } from "./groupEndpoints";
import {
  EXAMPLE_GROUP_ID,
  EXAMPLE_TIME,
  EXAMPLE_USER_ID,
  marketGroupResponseSchema,
  marketGroupSummarySchema,
} from "./groupViews";

/**
 * 市场的自动群（ADR-0280 / ADR-0284，SIGLA-2298），挂在 `/api/social/v1/market-groups`。`market` = `perp:<coin>` /
 * `spot:<tokenId>` / `outcome:<outcomeId>`。读接口与身份无关（含未登录访客，边缘缓存 5 秒）。
 */

/** 批量市场群接口一次最多的市场数（ADR-0284 §5）。 */
export const MARKET_GROUPS_BATCH_MAX = 20;

const market = z.string().min(1).max(80);

/** 批量「我的市场」：`markets` = 逗号分隔，1–20 个，按请求顺序回（畸形引用丢掉，不让整批失败）。 */
export const marketGroupsEndpoint = defineEndpoint({
  method: "GET",
  path: MARKET_GROUPS_API_BASE,
  request: z.strictObject({
    markets: z
      .string()
      .min(1)
      .max(MARKET_GROUPS_BATCH_MAX * 81),
  }),
  response: z.object({ items: z.array(marketGroupSummarySchema) }),
  errors: ["INVALID_MARKETS"],
  examples: [
    {
      name: "one active, one virtual",
      request: { markets: "perp:BTC,spot:142" },
      response: {
        items: [
          {
            market: "perp:BTC",
            state: "active",
            groupId: EXAMPLE_GROUP_ID,
            name: "BTC",
            origin: "asset",
            official: true,
            memberCount: 1200,
            onlineCount: 40,
          },
          {
            market: "spot:142",
            state: "virtual",
            groupId: null,
            name: "HYPE",
            origin: "asset",
            official: true,
            memberCount: 0,
            onlineCount: 0,
          },
        ],
      },
    },
  ],
});

/** 按市场找群 + 嵌入预览（在线数、默认频道最新 3 条）。 */
export const marketGroupEndpoint = defineEndpoint({
  method: "GET",
  path: `${MARKET_GROUPS_API_BASE}/:market`,
  request: z.strictObject({ market }),
  response: marketGroupResponseSchema,
  errors: [],
  examples: [
    {
      name: "active with preview",
      request: { market: "perp:BTC" },
      response: {
        state: "active",
        groupId: EXAMPLE_GROUP_ID,
        name: "BTC",
        origin: "asset",
        official: true,
        memberCount: 1200,
        onlineCount: 40,
        messages: [
          {
            seq: 42,
            senderId: EXAMPLE_USER_ID,
            role: "member",
            body: "gm",
            hasImage: false,
            at: EXAMPLE_TIME,
          },
        ],
        headSeq: 42,
      },
    },
    {
      name: "not tradable",
      request: { market: "perp:NOPE" },
      response: {
        state: "none",
        groupId: null,
        name: null,
        origin: null,
        official: false,
        memberCount: 0,
        onlineCount: 0,
        messages: [],
        headSeq: 0,
      },
    },
  ],
});

/** 加入市场群：虚群首次加入即落地（幂等）；`materialized` = 这次加入让群落地。 */
export const joinMarketGroupEndpoint = defineEndpoint({
  method: "POST",
  path: `${MARKET_GROUPS_API_BASE}/:market/join`,
  request: z.strictObject({ market }),
  response: z.object({ groupId: z.string(), role: groupRoleSchema, materialized: z.boolean() }),
  errors: GROUP_HTTP_ERRORS,
  examples: [
    {
      name: "materialized",
      request: { market: "spot:142" },
      response: { groupId: EXAMPLE_GROUP_ID, role: "member", materialized: true },
    },
  ],
});
