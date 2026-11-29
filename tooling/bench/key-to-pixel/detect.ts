// 帧检测：从一次按键前后的画面变化序列里找出字符出现的时刻。
// 每一帧的 changedPixels 是该帧测量区域相对按键前基线帧变化的像素数（由采集端算好）。

export type CapturedFrame = {
  // 帧上屏时刻，纳秒，和 keyDownAt 同一时钟（mach 绝对时间换算）
  at: number;
  changedPixels: number;
};

export type KeySample = {
  keyDownAt: number;
  frames: readonly CapturedFrame[];
};

export type DetectOptions = {
  // 低于该像素数的变化视为噪声（抗锯齿抖动、合成器色彩微差）
  minChangedPixels: number;
  timeoutMs: number;
};

export type Detection =
  | { kind: "hit"; latencyMs: number }
  | { kind: "miss" }
  // 按键前画面已偏离基线，无法归因到这次按键
  | { kind: "unstable" };

const NS_PER_MS = 1_000_000;

export function detectGlyph(sample: KeySample, options: DetectOptions): Detection {
  for (const frame of sample.frames) {
    if (frame.at < sample.keyDownAt) {
      if (frame.changedPixels >= options.minChangedPixels) return { kind: "unstable" };
      continue;
    }
    const latencyMs = (frame.at - sample.keyDownAt) / NS_PER_MS;
    if (latencyMs > options.timeoutMs) break;
    if (frame.changedPixels >= options.minChangedPixels) return { kind: "hit", latencyMs };
  }
  return { kind: "miss" };
}
