import { z } from "zod";

/**
 * 主线程长帧（SIGO-176）。React-free。
 *
 * 支持 Long Animation Frames API 的引擎（Chromium、Electron）按 LoAF 条目记录并按脚本归因；
 * 不支持的引擎（WebKit）退回 rAF 帧间隔：超过 50ms 的间隔记一次长帧，没有归因。
 */

const LONG_FRAME_MS = 50;
const UNATTRIBUTED = "(unattributed)";

const scriptSchema = z.object({
  invoker: z.string().optional(),
  sourceURL: z.string().optional(),
  sourceFunctionName: z.string().optional(),
  duration: z.number(),
});

// LoAF 条目 `toJSON()` 的形状；浏览器 API 也按外部输入收窄。
const entrySchema = z.object({
  startTime: z.number(),
  duration: z.number(),
  blockingDuration: z.number().optional(),
  scripts: z.array(scriptSchema).optional(),
});

interface LongFrame {
  readonly startTime: number;
  readonly duration: number;
  readonly blockingDuration: number;
  readonly scripts: readonly { readonly source: string; readonly duration: number }[];
}

export interface LongFrameSource {
  readonly source: string;
  readonly count: number;
  readonly durationMs: number;
}

export interface LongFrameSummary {
  /** 是否有 LoAF；false 时数字来自 rAF 间隔，没有归因。 */
  readonly supported: boolean;
  readonly count: number;
  readonly totalMs: number;
  readonly blockingMs: number;
  readonly top: readonly LongFrameSource[];
}

export interface LongFrames {
  readonly supported: boolean;
  /** 记一条 LoAF 条目（`toJSON()` 结果）；形状不对就忽略。 */
  record(entry: unknown): void;
  summary(limit?: number): LongFrameSummary;
  reset(): void;
}

function sourceOf({ invoker, sourceURL, sourceFunctionName }: z.infer<typeof scriptSchema>) {
  const file = sourceURL ? sourceURL.split(/[?#]/)[0]?.split("/").pop() : "";
  const where = sourceFunctionName || file ? `${sourceFunctionName ?? ""}@${file ?? ""}` : "";
  return [invoker, where].filter(Boolean).join(" ") || UNATTRIBUTED;
}

export function createLongFrames({
  supported,
  capacity = 500,
}: {
  supported: boolean;
  capacity?: number;
}): LongFrames {
  let frames: LongFrame[] = [];
  return {
    supported,
    record(entry) {
      const parsed = entrySchema.safeParse(entry);
      if (!parsed.success) return;
      const { startTime, duration, blockingDuration = 0, scripts = [] } = parsed.data;
      frames.push({
        startTime,
        duration,
        blockingDuration,
        scripts: scripts.length
          ? scripts.map((script) => ({ source: sourceOf(script), duration: script.duration }))
          : [{ source: UNATTRIBUTED, duration }],
      });
      if (frames.length > capacity) frames = frames.slice(-capacity);
    },
    summary(limit = 5) {
      const sources = new Map<string, { count: number; durationMs: number }>();
      for (const frame of frames) {
        for (const { source, duration } of frame.scripts) {
          const current = sources.get(source) ?? { count: 0, durationMs: 0 };
          current.count += 1;
          current.durationMs += duration;
          sources.set(source, current);
        }
      }
      return {
        supported,
        count: frames.length,
        totalMs: frames.reduce((sum, { duration }) => sum + duration, 0),
        blockingMs: frames.reduce((sum, { blockingDuration }) => sum + blockingDuration, 0),
        top: [...sources]
          .map(([source, { count, durationMs }]) => ({ source, count, durationMs }))
          .sort((left, right) => right.durationMs - left.durationMs)
          .slice(0, limit),
      };
    },
    reset() {
      frames = [];
    },
  };
}

export function supportsLongAnimationFrames() {
  return (
    typeof PerformanceObserver !== "undefined" &&
    PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")
  );
}

/** 开始采集，返回停止函数。 */
export function observeLongFrames(frames: LongFrames): () => void {
  if (frames.supported) {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) frames.record(entry.toJSON());
    });
    observer.observe({ type: "long-animation-frame", buffered: true });
    return () => observer.disconnect();
  }
  // 退路：前台时每帧量间隔。后台页 rAF 本来就停，不计。
  let last = 0;
  let handle = requestAnimationFrame(function tick(now) {
    if (last && document.visibilityState === "visible" && now - last > LONG_FRAME_MS)
      frames.record({ startTime: last, duration: now - last });
    last = document.visibilityState === "visible" ? now : 0;
    handle = requestAnimationFrame(tick);
  });
  return () => cancelAnimationFrame(handle);
}
