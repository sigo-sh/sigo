// 自动群绑定解析的市场快照（ADR-0280 §4「资格 = 交易页可交易全集」，SIGLA-2298）：经 perps / spot / outcome 三道
// `/server` 门各读一次，摆成 `@sigla/social` 的 `GroupMarketUniverse`。HL 没有上架 / 下架推送，快照按 isolate 缓存
// 60 秒——预览与首次加入共用，避免每次打开群链接都打三份全量元数据。
//
// 🔴 跨请求只缓存**已解析的数据**，不缓存 Promise，也不走 `SharedInfoTransport`（它在模块级合并在途请求）：workerd 禁止
// 在一个请求里等另一个请求发起的 I/O，共享在途 Promise 会让后来的请求挂死 / 报错（SIGLA-2298 本地实测）。
import { OutcomeInfoRepository, projectOutcomeGroupMarkets } from "@sigla/outcome/server";
import { PerpsInfoRepository } from "@sigla/perps/server";
import { createInfoClientOver, NetworkConfig, type Network } from "@sigla/shared-kernel/server";
import type { GroupMarketUniverse } from "@sigla/social/server";
import { SpotMarketDataRepository } from "@sigla/spot/server";

export const GROUP_MARKET_UNIVERSE_TTL_MS = 60_000;

/** 三个 context 的一轮读 → 群聊市场快照（纯装配；资格判据各 context 自己给）。 */
export async function readGroupMarketUniverse(network: Network): Promise<GroupMarketUniverse> {
  const config = new NetworkConfig(null);
  config.lockNetwork(network);
  const info = createInfoClientOver(config, (transport) => transport);
  const [perps, spotTokens, outcomeMeta] = await Promise.all([
    new PerpsInfoRepository(info).getPerpDexMultiverse(),
    new SpotMarketDataRepository(info).getTokenUniverse(network),
    new OutcomeInfoRepository(info).getOutcomeMetaDto(),
  ]);
  return {
    // 交易页下单区的唯一判据 `PerpMarket.isTradable`（主 dex 与 HIP-3 同一条）。
    perps: perps.markets.map((market) => ({ coin: market.coin, tradable: market.isTradable })),
    spotTokens: spotTokens.map((token) => ({
      tokenId: token.tokenId,
      index: token.index,
      name: token.name,
      displayName: token.displayName,
      tradable: token.tradableBase,
    })),
    outcomes: projectOutcomeGroupMarkets(outcomeMeta).map((entry) => ({
      outcomeId: entry.outcomeId,
      questionId: entry.questionId,
      series: entry.series,
      name: entry.title,
      // 投影只给在架可交易的（question 的未结算 named outcome、在架 standalone）。
      tradable: true,
    })),
  };
}

interface CachedUniverse {
  readonly fetchedAtMs: number;
  readonly universe: GroupMarketUniverse;
}

const cache = new Map<Network, CachedUniverse>();

/** 带 isolate 缓存的读：命中给已解析的快照；没命中各自读一次（读失败不进缓存）。 */
export async function cachedGroupMarketUniverse(
  network: Network,
  nowMs: number,
  read: (network: Network) => Promise<GroupMarketUniverse> = readGroupMarketUniverse,
): Promise<GroupMarketUniverse> {
  const hit = cache.get(network);
  if (hit !== undefined && nowMs - hit.fetchedAtMs < GROUP_MARKET_UNIVERSE_TTL_MS)
    return hit.universe;
  const universe = await read(network);
  cache.set(network, { fetchedAtMs: nowMs, universe });
  return universe;
}

/** 测试用：清掉 isolate 缓存（夹具换了 HL 元数据后重读）。 */
export function resetGroupMarketUniverseCache(): void {
  cache.clear();
}
