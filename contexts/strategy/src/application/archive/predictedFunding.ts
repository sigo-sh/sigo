import { bucketStart } from "../../domain/archive/aggregation";
import { CLOSE_SETTLE_MS } from "../../domain/archive/collectionJobs";
import { minuteOf, nextMinuteCheckAt } from "../../domain/archive/intrabarWatch";
import type { PredictedFundingSample } from "../../domain/archive/marketMinutes";
import type { PredictedFundingMarket } from "../../domain/archive/predictedFunding";
import {
  hlInfoWeight,
  remainingBackgroundWeight,
  WEIGHT_WINDOW_MS,
  type WeightShares,
} from "../../domain/archive/throttle";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { HlRequestError, type CollectorStateRepository, type HlMarketDataPort } from "./ports";

interface SampleProgress {
  readonly attemptedAt: number;
  readonly failures: number;
}

export interface PredictedFundingBuffer {
  progress(): SampleProgress | undefined;
  saveProgress(progress: SampleProgress): void;
  saveSample(at: number, markets: readonly PredictedFundingMarket[]): void;
  recent(coin: string, from: number, to: number): readonly PredictedFundingSample[];
  sealOldestHour(before: number): void;
  pendingChunks(limit: number): { id: string; key: string; value: unknown }[];
  acknowledgeChunk(id: string): void;
}

interface PredictedFundingDeps {
  readonly hl: Pick<HlMarketDataPort, "predictedFundings">;
  readonly state: Pick<
    CollectorStateRepository,
    "earliestDue" | "spendsSince" | "recordSpend" | "recordEvent"
  >;
  readonly buffer: PredictedFundingBuffer;
  readonly shares: WeightShares;
  readonly now: () => number;
  readonly putIfAbsent: (key: string, value: unknown) => Promise<void>;
}

const REQUEST_WEIGHT = hlInfoWeight("predictedFundings", 0);
const PUT_CONCURRENCY = 4;
const PUTS_PER_ALARM = 12;

async function sample(deps: PredictedFundingDeps, now: number): Promise<void> {
  const last = deps.buffer.progress();
  if (last !== undefined && minuteOf(last.attemptedAt) >= minuteOf(now)) return;

  const due = deps.state.earliestDue();
  const lookahead = now + WEIGHT_WINDOW_MS;
  // 也考虑还没被 Cron 排进队列的下一轮 15m 收盘。
  const lastSettlement = bucketStart(now, "15m") + CLOSE_SETTLE_MS;
  const nextSettlement =
    now < lastSettlement ? lastSettlement : lastSettlement + TIMEFRAME_MS["15m"];
  if (
    remainingBackgroundWeight(
      deps.state.spendsSince(now - WEIGHT_WINDOW_MS),
      deps.shares,
      nextSettlement <= lookahead || (due !== null && due <= lookahead),
    ) < REQUEST_WEIGHT
  )
    return;

  const progress = { attemptedAt: now, failures: last?.failures ?? 0 };
  // 发请求前同步预留，等待上游时进来的账户预检也会看到这笔。
  deps.buffer.saveProgress(progress);
  deps.state.recordSpend({ at: now, weight: REQUEST_WEIGHT, source: "predictedFundings" });

  let markets: readonly PredictedFundingMarket[];
  try {
    markets = await deps.hl.predictedFundings();
  } catch (error) {
    const failures = progress.failures + 1;
    deps.buffer.saveProgress({ ...progress, failures });
    deps.state.recordEvent({
      at: now,
      kind: "predicted_fundings_failed",
      coin: null,
      interval: null,
      detail: {
        attempts: failures,
        error: error instanceof Error ? error.name : "unknown",
        status: error instanceof HlRequestError ? error.status : null,
      },
    });
    return;
  }
  // 请求跨越分钟边界时，预测值只能给收到响应后的判断使用。
  deps.buffer.saveSample(deps.now(), markets);
  deps.buffer.saveProgress({ ...progress, failures: 0 });
}

async function publish(deps: PredictedFundingDeps): Promise<void> {
  const pending = deps.buffer.pendingChunks(PUTS_PER_ALARM);
  let failure: PromiseRejectedResult | undefined;
  for (let offset = 0; offset < pending.length; offset += PUT_CONCURRENCY) {
    const batch = await Promise.allSettled(
      pending.slice(offset, offset + PUT_CONCURRENCY).map(async ({ id, key, value }) => {
        await deps.putIfAbsent(key, value);
        deps.buffer.acknowledgeChunk(id);
      }),
    );
    failure ??= batch.find((result) => result.status === "rejected");
  }
  if (failure !== undefined) throw failure.reason;
}

/** 在盘中检查和 15m 队列之后跑一拍，封存已过去的 UTC 小时。 */
export async function runPredictedFundingTick(deps: PredictedFundingDeps): Promise<number> {
  const now = deps.now();
  await sample(deps, now);
  deps.buffer.sealOldestHour(bucketStart(now, "1h"));
  await publish(deps);
  return nextMinuteCheckAt(now);
}
