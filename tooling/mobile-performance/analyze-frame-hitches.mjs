import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const round = (value) => Math.round(value * 1000) / 1000;

/** hitch 判据：该帧间隔超过当时刷新间隔的这个倍数。切窗与阈值只此一处，下游一律引用。 */
export const HITCH_THRESHOLD_MULTIPLE = 1.5;

export function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

/**
 * 按原生触摸起点切窗：每次触摸后 windowMs 内的逐帧间隔。
 * `expectedMs` 取自上一帧当时的 `targetTimestamp`，故刷新率是实测的、不是假设的。
 * 样本不足直接抛错——该轮作废，绝不外推补齐（SIGLA-609 协议第 2 条）。
 */
export function sliceTouchWindows(records, windowMs = 1000) {
  const frames = records.filter((record) => record.kind === "frame");
  const touches = records.filter((record) => record.kind === "touch");
  if (frames.length < 2) throw new Error("缺少逐帧样本，拒绝生成动画 hitch 结论");
  if (touches.length === 0) throw new Error("缺少原生触摸样本");

  return touches.map((touch, touchIndex) => {
    const end = touch.nativeSeconds + windowMs / 1000;
    const inWindow = frames.filter(
      (frame, index) =>
        frame.nativeSeconds <= end &&
        (frame.nativeSeconds >= touch.nativeSeconds ||
          frames[index + 1]?.nativeSeconds >= touch.nativeSeconds),
    );
    const intervals = inWindow.slice(1).map((frame, index) => {
      const previous = inWindow[index];
      const actualMs = (frame.nativeSeconds - previous.nativeSeconds) * 1000;
      const expectedMs = (previous.targetSeconds - previous.nativeSeconds) * 1000;
      return { actualMs, expectedMs, multiple: actualMs / expectedMs };
    });
    if (intervals.length === 0) throw new Error(`触摸 ${touchIndex} 后没有逐帧样本`);
    return { touchIndex, touch, frameCount: inWindow.length, intervals };
  });
}

export function summarizeFrameHitches(records, windowMs = 1000) {
  const touchWindows = sliceTouchWindows(records, windowMs).map(
    ({ touchIndex, touch, frameCount, intervals }) => {
      const expected = median(intervals.map((interval) => interval.expectedMs));
      const hitches = intervals.filter((interval) => interval.multiple > HITCH_THRESHOLD_MULTIPLE);
      return {
        touchIndex,
        nativeSeconds: touch.nativeSeconds,
        windowMs,
        frameCount,
        refreshIntervalMs: round(expected),
        maxFrameIntervalMs: round(Math.max(...intervals.map((interval) => interval.actualMs))),
        hitchCount: hitches.length,
        largestHitchMultiple: round(Math.max(1, ...hitches.map((interval) => interval.multiple))),
      };
    },
  );
  return {
    status: "partial simulator native-frame measurement",
    touchWindows,
    limitation:
      "CADisplayLink 回调间隔是原生主线程帧调度样本，不等同 GPU 实际呈现；探针按系统当时 targetTimestamp 推导刷新间隔，不假设固定 60/120Hz。",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [tracePath, outputPath, windowArg] = process.argv.slice(2);
  if (!tracePath || !outputPath) {
    throw new Error("用法: node analyze-frame-hitches.mjs <touch.ndjson> <output.json> [windowMs]");
  }
  const records = (await readFile(tracePath, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const report = summarizeFrameHitches(records, windowArg ? Number(windowArg) : 1000);
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
}
