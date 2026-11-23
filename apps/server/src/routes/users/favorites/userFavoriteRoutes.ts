import { Hono } from "hono";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import { listFavoritesEndpoint, syncFavoritesEndpoint } from "@sigla/users/contract";
import {
  createD1FavoritesRepository,
  isValidFavoriteKey,
  syncUserFavorites,
  UserError,
} from "@sigla/users/server";

import type { ServerEnv } from "../../../bindings";
import { requireUserActor, userDatabase, verifiedActorOf } from "../userHttp";

/** `/me/favorites`：契约门（ADR-0319，SIG-228）——形状与方法门来自描述符，鉴权挂 `before`。 */
export const userFavoriteRoutes = new Hono<ServerEnv>();
const base = listFavoritesEndpoint.path;

mountEndpoint(
  userFavoriteRoutes,
  listFavoritesEndpoint,
  async ({ network, cursor }, c) =>
    createD1FavoritesRepository(userDatabase(c)).list(verifiedActorOf(c), network, cursor ?? ""),
  { base, before: requireUserActor() },
);

mountEndpoint(
  userFavoriteRoutes,
  syncFavoritesEndpoint,
  async ({ network, operations }, c) => {
    // 市场键的语义（按市场类型判键形）是 domain 规则，契约只卡字符集。
    if (!operations.every((item) => isValidFavoriteKey(item.marketType, item.marketKey)))
      throw new UserError("VALIDATION_ERROR");
    return syncUserFavorites(
      createD1FavoritesRepository(userDatabase(c)),
      verifiedActorOf(c),
      network,
      operations,
      c.get("nowMs"),
    );
  },
  { base, before: requireUserActor() },
);
