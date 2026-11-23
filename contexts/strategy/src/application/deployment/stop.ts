import { bucketStart } from "../../domain/archive/aggregation";
import { STOP_PRICE_MAX_AGE_MS } from "../../domain/deployment/schedule";
import { stoppedDeployment } from "../../domain/deployment/transitions";
import type { Deployment } from "../../domain/entities/deployment";
import { isMinuteTimeframe, TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { deploymentBars } from "./bars";
import { loadDeployment, reportDeployments, saveAndNotify, type DeploymentDeps } from "./deps";
import {
  stopLiveDeployment,
  type LiveStopPosition,
  type LiveStopResult,
} from "./live/liveLifecycle";
import { accountReadBusy, type LiveAccountReadBusy } from "./live/liveTrading";

export type StopDeploymentResult =
  | { readonly ok: true; readonly deployment: Deployment }
  /** `no_price`：最近一小时没有收盘的价（采集落后），不按陈旧价格平仓。 */
  | { readonly ok: false; readonly error: "deployment_not_found" | "no_price" };

/** 一个停止取价：收盘价与它的收盘时刻。 */
interface StopPrice {
  readonly price: string;
  readonly closedAt: number;
}

/** 15m 及以上：归档里最近一根已收盘的 15m（2026-11-02 大佬裁决）。 */
async function fifteenMinuteStopPrice(
  deps: DeploymentDeps,
  coin: string,
  now: number,
): Promise<StopPrice | null> {
  const fifteen = TIMEFRAME_MS["15m"];
  const recent = await deps.archive.candles(
    coin,
    "15m",
    now - STOP_PRICE_MAX_AGE_MS - fifteen,
    bucketStart(now, "15m"),
  );
  const latest = recent.rows.at(-1);
  return latest === undefined ? null : { price: latest.close, closedAt: latest.time + fifteen };
}

/**
 * 1m / 5m（SIG-206，2026-11-20 大佬批）：部署自己那条 1m（归档 + 采集缓冲）里推进到的那根之后最近收盘的一根；没有就用部署
 * 自己最近一根的收盘价。取价时刻不早于游标那根的收盘，不会拿比部署已经看到的更旧的价。
 */
async function minuteStopPrice(
  deps: DeploymentDeps,
  deployment: Deployment,
  now: number,
): Promise<StopPrice> {
  const { coin, interval } = deployment.config;
  const after = deployment.cursor + TIMEFRAME_MS[interval];
  const bars = await deploymentBars(deps, coin, "1m", after);
  const from = Math.max(after, now - STOP_PRICE_MAX_AGE_MS - TIMEFRAME_MS["1m"]);
  const latest = (await bars.candles(from, bucketStart(now, "1m"))).at(-1);
  const own: StopPrice = { price: deployment.lastClose, closedAt: after };
  return latest === undefined
    ? own
    : { price: latest.close, closedAt: latest.time + TIMEFRAME_MS["1m"] };
}

/**
 * 用户停止（运行中或暂停中都行）；已停止的原样返回。模拟按最近一根已收盘的价平仓（15m 及以上取 15m，2026-11-02 大佬裁决；
 * 1m / 5m 取部署自己的 1m，SIG-206），只有平仓一种；实盘按 `position` 二选一（spec §11.6）。
 */
export async function stopDeployment(
  deps: DeploymentDeps,
  deploymentId: string,
  position: LiveStopPosition = "close",
): Promise<StopDeploymentResult | LiveStopResult | LiveAccountReadBusy> {
  const loaded = loadDeployment(deps, deploymentId);
  if (loaded === null) return { ok: false, error: "deployment_not_found" };
  const { deployment, snapshot } = loaded;
  if (deployment.status === "stopped") return { ok: true, deployment };
  if (deployment.mode === "live") {
    const { live } = deps;
    const stopDeps =
      live?.stopAccounts === undefined
        ? deps
        : { ...deps, live: { ...live, accounts: live.stopAccounts } };
    const result = await stopLiveDeployment(stopDeps, deployment, snapshot, position).catch(
      accountReadBusy,
    );
    if (result.ok) await reportDeployments(deps);
    return result;
  }
  const now = deps.now();
  const { coin, interval } = deployment.config;
  const [market, latest] = await Promise.all([
    deps.archive.market(coin),
    isMinuteTimeframe(interval)
      ? minuteStopPrice(deps, deployment, now)
      : fifteenMinuteStopPrice(deps, coin, now),
  ]);
  // 收盘不早于一小时前才用。
  const fresh = latest !== null && latest.closedAt >= now - STOP_PRICE_MAX_AGE_MS;
  if (market === null || latest === null || !fresh) return { ok: false, error: "no_price" };
  const stopped = stoppedDeployment(deployment, snapshot, {
    market: market.value,
    price: latest.price,
    time: now,
    reason: "user",
  });
  saveAndNotify(deps, stopped);
  await reportDeployments(deps);
  return { ok: true, deployment: stopped.deployment };
}
