import { bucketStart } from "../../domain/archive/aggregation";
import {
  ARCHIVE_RETRY_MS,
  isArchiveCloseStale,
  oldestFreshClose,
} from "../../domain/deployment/schedule";
import type { Deployment } from "../../domain/entities/deployment";
import type { RunConfig } from "../../domain/value-objects/runConfig";
import { isMinuteTimeframe, TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { deploymentBars, type DeploymentBarSources } from "./bars";
import { saveAndNotify, type DeploymentDeps } from "./deps";

export const MARKET_DATA_STALE = {
  code: "no_market_data",
  message: "Market data is behind. Try again in a moment.",
  archiveStale: true,
} as const;

const NO_MARKET_DATA = {
  code: "no_market_data",
  message: "No archived candles for this coin and timeframe",
} as const;

/** 分钟周期断续补根时，同一部署最多每 15 分钟记一次等待。 */
const MINUTE_WAIT_EVENT_COOLDOWN_MS = 15 * 60_000;

/** 启动前看实际读得到的收盘根，覆盖范围内也可能缺根。 */
export async function archiveStartProblem(
  deps: DeploymentBarSources,
  { coin, interval }: Pick<RunConfig, "coin" | "interval">,
  now: number,
) {
  const bars = await deploymentBars(deps, coin, interval);
  if (bars.range === null) return NO_MARKET_DATA;
  const oldest = oldestFreshClose(now, interval);
  const through = Math.min(bars.range.to, bucketStart(now, interval));
  if (through < oldest) return MARKET_DATA_STALE;
  const step = TIMEFRAME_MS[interval];
  const from = Math.max(bars.range.from, bucketStart(oldest, interval) - step);
  if (from >= through) return MARKET_DATA_STALE;
  const last = (await bars.candles(from, through)).at(-1);
  return last !== undefined && !isArchiveCloseStale(last.time + step, now, interval)
    ? null
    : MARKET_DATA_STALE;
}

/** 上次等待还未解除时不重复记。分钟周期还需等冷却结束，避免归档零星补根时刷屏。 */
export function retryMissingCandle(
  deps: DeploymentDeps,
  deployment: Deployment,
  now: number,
): void {
  const { interval } = deployment.config;
  const step = TIMEFRAME_MS[interval];
  const from = deployment.cursor + step;
  const nextRunAt = now + ARCHIVE_RETRY_MS;
  if (deployment.status === "running" && isArchiveCloseStale(from, now, interval)) {
    const [latest] = deps.deployments.events(deployment.id, { waitingForCandle: true, limit: 1 });
    const event = latest?.event;
    const alreadyReported =
      event?.kind === "bars_missing" &&
      (deployment.cursor < event.from ||
        (isMinuteTimeframe(interval) && now - event.time < MINUTE_WAIT_EVENT_COOLDOWN_MS));
    if (!alreadyReported) {
      const snapshot = deps.deployments.snapshot(deployment.id);
      if (snapshot !== null) {
        saveAndNotify(deps, {
          deployment: { ...deployment, nextRunAt },
          change: {
            snapshot,
            events: [{ kind: "bars_missing", waiting: true, time: now, from, to: from + step }],
            equity: null,
          },
        });
        return;
      }
    }
  }
  deps.deployments.reschedule(deployment.id, nextRunAt);
}
