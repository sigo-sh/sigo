// 交易员搜索的运行时装配：从当前 Worker 的 HL endpoint 判网络，再把 users / leaderboard 两个读面接起来。
// 隐私过滤仍只在 users D1 查询与 searchTraders 里，本文件不复制规则。
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import type { Network } from "@sigla/shared-kernel/server";
import {
  findIndiscoverableAddresses,
  findTraderAddressLookup,
  getTraderSearchUserByAddress,
  searchUsersByName,
} from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { readTraderLeaderboard } from "./traderLeaderboard";
import type { TraderRecommendationDeps } from "./traderRecommendations";
import type { TraderSearchDeps } from "./traderSearch";
import { userRepositoryRuntime } from "./userHttp";

/** 与 HL endpoint 对齐的部署网络；未知配置 fail closed，不猜成 mainnet。 */
export function traderNetwork(env: ServerEnv["Bindings"]): Network {
  const url = env.HYPERLIQUID_API_URL ?? "";
  if (url.includes("testnet")) return "testnet";
  if (url === "https://api.hyperliquid.xyz") return "mainnet";
  throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
}

export function traderSearchRuntime(c: Context<ServerEnv>): TraderSearchDeps {
  const repository = userRepositoryRuntime(c);
  const network = traderNetwork(c.env);
  const nowMs = c.get("nowMs");
  return {
    searchUsers: (query, limit) => searchUsersByName(repository, query, limit),
    findUserByAddress: (address) => getTraderSearchUserByAddress(repository, address),
    findIndiscoverableAddresses: (addresses) => findIndiscoverableAddresses(repository, addresses),
    readLeaderboard: () => readTraderLeaderboard(network, nowMs),
  };
}

/** 推荐接口的运行时装配：与搜索共用同一份 Leaderboard 缓存与 users 地址反查。 */
export function traderRecommendationRuntime(c: Context<ServerEnv>): TraderRecommendationDeps {
  const repository = userRepositoryRuntime(c);
  const network = traderNetwork(c.env);
  const nowMs = c.get("nowMs");
  return {
    readLeaderboard: () => readTraderLeaderboard(network, nowMs),
    lookupAddresses: (addresses) => findTraderAddressLookup(repository, addresses),
  };
}
