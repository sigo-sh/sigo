// 接缝 A 的性能测量工具（SIGO-154）：只经公开接口和浏览器帧回调测量，不碰视图内部。
//
// 关键手法「帧夹测」：rAF 回调在同一帧里按登记顺序执行。先登记回调 A，再触发会让视图调度渲染的动作
// （视图在动作里登记自己的渲染回调 B），最后登记回调 C。下一帧依次跑 A → B → C，
// C 的开始时间减 A 的开始时间就是视图这一帧的渲染开销，不需要在 view.ts 里加测量钩子。
import type { Mounted } from "./fixture.ts";

/** 等下一帧，返回该帧回调开始时的时间（performance.now）。 */
export function frame(): Promise<number> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve(performance.now()));
  });
}

export interface FrameProbe<T> {
  /** 动作开始前的时间。 */
  readonly start: number;
  /** 本帧视图渲染开销（C − A），毫秒。 */
  readonly renderMs: number;
  /** 从动作开始到本帧渲染结束（C 开始）的时间，毫秒；包含等垂直同步的时间。 */
  readonly latencyMs: number;
  /** 回调 C 里的观察结果（此时本帧渲染已完成，读到的就是这一帧画出的内容）。 */
  readonly observed: T;
}

/**
 * 帧夹测：act 同步触发视图调度渲染；observe 在本帧渲染之后执行（读像素、读文本）。
 * act 返回 Promise 时（例如 CDP 组合），C 在 act 完成后才登记；A 照旧在 act 之前登记。
 * 如果 act 跨过了一帧，A 已经在更早的帧里执行，renderMs 会把等待也算进去，因此 act 应尽快完成。
 */
export async function probeFrame<T>(
  act: () => void | Promise<void>,
  observe: () => T,
): Promise<FrameProbe<T>> {
  let before = 0;
  requestAnimationFrame(() => {
    before = performance.now();
  });
  const start = performance.now();
  await act();
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      const after = performance.now();
      resolve({
        start,
        renderMs: after - before,
        latencyMs: after - start,
        observed: observe(),
      });
    });
  });
}

export interface Distribution {
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
  readonly mean: number;
  readonly n: number;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const index = Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? Number.NaN;
}

export function distribution(samples: readonly number[]): Distribution {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    p50: round(quantile(sorted, 0.5)),
    p95: round(quantile(sorted, 0.95)),
    p99: round(quantile(sorted, 0.99)),
    max: round(sorted.at(-1) ?? Number.NaN),
    mean: round(sum / sorted.length),
    n: sorted.length,
  };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * 本机标尺：在同尺寸的 canvas 上用同样的字体按格子画满一屏（背景块 + 字形），取一次整屏绘制的中位耗时。
 * CI 机器与本地开发机的绝对速度差几倍，门禁比较的是「视图开销 / 标尺」，抵消机器和浏览器后端的差异。
 */
export function calibrate(mounted: Mounted, batches = 8, perBatch = 6): number {
  const { cols, rows, cellSize } = mounted.view;
  const scale = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(cols * cellSize.width * scale);
  canvas.height = Math.ceil(rows * cellSize.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("标尺取不到 2d 上下文");
  context.scale(scale, scale);
  context.font = "16px monospace";
  context.textBaseline = "alphabetic";
  const glyphs = "abcdefghijklmnopqrstuvwxyz0123456789{}[]()<>=+-*/";
  // 按批计时再除以批内次数：WebKit 的 performance.now 只有 1ms 精度，单次整屏绘制只有几毫秒，逐次计时误差太大。
  const samples: number[] = [];
  let round = 0;
  for (let batch = 0; batch < batches; batch += 1) {
    const begin = performance.now();
    for (let repeat = 0; repeat < perBatch; repeat += 1, round += 1) {
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
          context.fillStyle = (row + col + round) % 7 === 0 ? "#203040" : "#101010";
          context.fillRect(
            col * cellSize.width,
            row * cellSize.height,
            cellSize.width,
            cellSize.height,
          );
          context.fillStyle = "#f0f0f0";
          context.fillText(
            glyphs[(row * cols + col + round) % glyphs.length] ?? "x",
            col * cellSize.width,
            row * cellSize.height + cellSize.height - 4,
          );
        }
      }
      // 读回一个像素，逼浏览器把绘制命令真正执行完（否则只量到命令入队）。
      context.getImageData(0, 0, 1, 1);
    }
    samples.push((performance.now() - begin) / perBatch);
  }
  return distribution(samples).p50;
}

/** 模拟 agent 输出的一行：SGR 颜色、中英混排、行尾换行，约 60–70 格宽。按 seed 变化，避免每帧内容相同。 */
export function outputLine(seed: number): string {
  const colors = [31, 32, 33, 34, 35, 36, 0];
  const words = ["const", "value", "终端", "render", "=>", "await", "输入法", "frame", "42", "{}"];
  let line = "";
  for (let step = 0; step < 12; step += 1) {
    const index = seed + step * 7;
    line += `\x1b[${colors[index % colors.length] ?? 0}m${words[index % words.length] ?? "x"}\x1b[0m `;
  }
  return `${line}\r\n`;
}
