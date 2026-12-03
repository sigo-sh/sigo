// 吞吐基准帧检测与汇总（SIGO-318）：从 ScreenCaptureKit 落盘的原始帧序列里判定
// 结束色标首次稳定上屏的时刻，计算端到端墙钟耗时（ms）与有效吞吐（MiB/s）。
import { z } from "zod";

const NS_PER_MS = 1_000_000;
const BYTES_PER_MIB = 1024 * 1024;

export const throughputFrameSchema = z.object({
  at: z.number(),
  markerPixels: z.number().int().nonnegative(),
  changedPixels: z.number().int().nonnegative(),
});

export type ThroughputFrame = z.infer<typeof throughputFrameSchema>;

export const throughputSampleSchema = z.object({
  startedAtNs: z.number(),
  ptyDoneMs: z.number().optional(),
  frames: z.array(throughputFrameSchema),
});

export type ThroughputSample = z.infer<typeof throughputSampleSchema>;

export interface ThroughputDetectOptions {
  readonly minMarkerPixels: number;
  readonly timeoutMs: number;
}

export type ThroughputDetection =
  | {
      readonly kind: "done";
      readonly durationMs: number;
      readonly markerAtNs: number;
      readonly framesCaptured: number;
    }
  | { readonly kind: "dirty_baseline" }
  | { readonly kind: "timeout" };

export interface ThroughputSummary {
  readonly n: number;
  readonly medianMs: number;
  readonly minMs: number;
  readonly maxMs: number;
  readonly meanMs: number;
  readonly medianMiBPerSec: number;
}

/** 判定单次吞吐样本：开始前色标已存在判为脏基线，开始后首帧达阈值记为上屏完成。 */
export function detectThroughputRun(
  sample: ThroughputSample,
  options: ThroughputDetectOptions,
): ThroughputDetection {
  for (const frame of sample.frames) {
    if (frame.at < sample.startedAtNs) {
      if (frame.markerPixels >= options.minMarkerPixels) return { kind: "dirty_baseline" };
      continue;
    }
    const durationMs = (frame.at - sample.startedAtNs) / NS_PER_MS;
    if (durationMs > options.timeoutMs) break;
    if (frame.markerPixels >= options.minMarkerPixels) {
      return {
        kind: "done",
        durationMs,
        markerAtNs: frame.at,
        framesCaptured: sample.frames.length,
      };
    }
  }
  return { kind: "timeout" };
}

/** 汇总多轮吞吐墙钟时间（取真实中位数及对应 MiB/s）。 */
export function summarizeThroughputRuns(
  durationsMs: readonly number[],
  payloadBytes: number,
): ThroughputSummary {
  if (durationsMs.length === 0) throw new Error("没有有效吞吐样本，无法统计");
  const sorted = durationsMs.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  const minMs = sorted[0] ?? 0;
  const maxMs = sorted.at(-1) ?? 0;
  const meanMs = sorted.reduce((acc, value) => acc + value, 0) / sorted.length;
  const medianMiBPerSec = medianMs > 0 ? payloadBytes / BYTES_PER_MIB / (medianMs / 1000) : 0;
  return {
    n: sorted.length,
    medianMs,
    minMs,
    maxMs,
    meanMs,
    medianMiBPerSec,
  };
}
