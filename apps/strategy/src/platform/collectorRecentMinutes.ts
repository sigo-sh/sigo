import type {
  MarketMinuteRow,
  RecentMarketMinutes,
  RecentMinutesPort,
} from "@sigla/strategy/server";

import type { Env } from "../bindings";
import { ARCHIVE_COLLECTOR_NAME } from "../collector/ArchiveCollector";

/**
 * 1m / 5m 部署接在归档末端之后的近期 1m（SIG-206）：问本环境采集 DO 的 `recentMinutes`。尽力而为：问不到交给 `onFailure`
 * 记日志、给空，部署按归档推进、30 秒后再看。
 */
export function collectorRecentMinutes(
  env: Pick<Env, "ARCHIVE_COLLECTOR">,
  onFailure: (error: unknown) => void,
): RecentMinutesPort {
  return {
    async recentMinutes(coin, from) {
      try {
        return await env.ARCHIVE_COLLECTOR.getByName(ARCHIVE_COLLECTOR_NAME).recentMinutes(
          coin,
          from,
        );
      } catch (error) {
        onFailure(error);
        return [];
      }
    },
  };
}

export function collectorRecentMarketMinutes(
  env: Pick<Env, "ARCHIVE_COLLECTOR">,
  onFailure: (error: unknown) => void,
): RecentMarketMinutes {
  return async (coin, source, from, to) => {
    try {
      // RPC 类型把 tuple 扩成了数组，返回值仍由采集 DO 按原 tuple 形状组装。
      return (await env.ARCHIVE_COLLECTOR.getByName(ARCHIVE_COLLECTOR_NAME).recentMarketMinutes(
        coin,
        source,
        from,
        to,
      )) as unknown as readonly MarketMinuteRow[];
    } catch (error) {
      onFailure(error);
      return [];
    }
  };
}
