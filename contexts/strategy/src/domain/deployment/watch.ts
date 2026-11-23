import type { IntrabarWatch } from "../archive/intrabarWatch";
import { exitBandOf } from "../engine/intrabar";
import type { EngineSnapshot } from "../engine/session";
import type { Deployment } from "../entities/deployment";
import type { MarketSpec } from "../value-objects/marketData";
import { TIMEFRAME_MS } from "../value-objects/timeframe";

// 部署在正在走的那根里的盘中监视（spec §5「盘中止损检查」，SIGLA-1878）：所有者 DO 报给采集 DO，采集按它比对 1m。

/**
 * 推进到游标之后，下一根（正在走的那根）要盯的触发区间：有待开盘成交的市价单 → 开盘待定；持仓上有离场单 / 强平价 → 区间；
 * 没有要盯的、或已停止 → null。暂停中的照样盯（离场单与强平照常）。1m 部署不盯（SIG-206）：一根就是一分钟，收盘那一步按这根
 * 的高低价判离场单与强平，和按 1m 盘中检查是同一根数据。
 */
export function deploymentWatch(
  deployment: Deployment,
  snapshot: EngineSnapshot,
  market: MarketSpec,
): IntrabarWatch | null {
  if (deployment.status === "stopped" || deployment.config.interval === "1m") return null;
  const band = exitBandOf(snapshot, deployment.config, market);
  if (band === null) return null;
  const from = deployment.cursor + TIMEFRAME_MS[deployment.config.interval];
  const pending = band === "open_pending";
  return {
    deploymentId: deployment.id,
    coin: deployment.config.coin,
    from,
    to: from + TIMEFRAME_MS[deployment.config.interval],
    below: pending ? null : band.below,
    above: pending ? null : band.above,
    openPending: pending,
  };
}
