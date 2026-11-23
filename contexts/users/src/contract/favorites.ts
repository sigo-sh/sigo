import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { USER_API_BASE } from "./base";

/**
 * 收藏同步（`/me/favorites`）的线上形状。市场键的语义校验（`isValidFavoriteKey`：按市场类型判键形）是 domain 规则，
 * 由 server handler 复验，契约只卡字符集与长度。
 */
const networkSchema = z.enum(["mainnet", "testnet"]);
const marketTypeSchema = z.enum(["perps", "spot", "outcome", "trader"]);

const favoriteItemSchema = z.object({
  marketType: marketTypeSchema,
  marketKey: z.string(),
  selected: z.boolean(),
  version: z.number(),
});

export type FavoriteItemWire = z.output<typeof favoriteItemSchema>;

const FAVORITE_ITEM = {
  marketType: "perps",
  marketKey: "BTC",
  selected: true,
  version: 3,
} as const satisfies z.input<typeof favoriteItemSchema>;

/** 按网络分页列出本人收藏（游标为空 = 第一页）。 */
export const listFavoritesEndpoint = defineEndpoint({
  method: "GET",
  path: `${USER_API_BASE}/me/favorites`,
  request: z.strictObject({
    network: networkSchema,
    cursor: z.exactOptional(z.string().max(150)),
  }),
  response: z.object({ items: z.array(favoriteItemSchema), nextCursor: z.string().nullable() }),
  errors: ["INVALID_CURSOR"],
  examples: [
    {
      name: "first page",
      request: { network: "mainnet" },
      response: { items: [FAVORITE_ITEM], nextCursor: null },
    },
  ],
});

/** 批量同步收藏操作（乐观并发：`baseVersion` 落后 → 该条 `conflict` 并回服务端现值）。 */
export const syncFavoritesEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/me/favorites/sync`,
  request: z.strictObject({
    network: networkSchema,
    operations: z
      .array(
        z.strictObject({
          id: z.uuidv4(),
          marketType: marketTypeSchema,
          marketKey: z.string().regex(/^[A-Za-z0-9_:.@/-]{1,128}$/),
          selected: z.boolean(),
          baseVersion: z
            .number()
            .int()
            .min(0)
            .max(Number.MAX_SAFE_INTEGER - 1),
        }),
      )
      .min(1)
      .max(20),
  }),
  response: z.object({
    results: z.array(
      z.object({
        id: z.string(),
        status: z.enum(["applied", "converged", "conflict"]),
        item: favoriteItemSchema,
      }),
    ),
  }),
  errors: [],
  examples: [
    {
      name: "one applied",
      request: {
        network: "mainnet",
        operations: [
          {
            id: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed",
            marketType: "perps",
            marketKey: "BTC",
            selected: true,
            baseVersion: 2,
          },
        ],
      },
      response: {
        results: [
          { id: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed", status: "applied", item: FAVORITE_ITEM },
        ],
      },
    },
  ],
});
