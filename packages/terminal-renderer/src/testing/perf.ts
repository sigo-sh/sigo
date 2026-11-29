// 接缝 3 的测量工具（SIGO-182）：分布统计、本机标尺、模拟 agent 输出。标尺与输出行和 terminal-view 的
// 性能门禁（SIGO-154，packages/terminal-view/src/testing/perf.ts）同一写法，两边的归一化值可以对照。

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

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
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

/** 等下一帧，返回该帧回调开始时的时间。 */
export function frame(): Promise<number> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve(performance.now()));
  });
}

/**
 * 帧夹测（同 terminal-view）：先登记回调 A，再做会让视图排渲染的动作，最后登记回调 C；
 * 下一帧依次跑 A → 视图渲染 → C，C − A 就是这一帧主线程的渲染开销。
 */
export async function probeFrame(act: () => void): Promise<number> {
  let before = 0;
  requestAnimationFrame(() => {
    before = performance.now();
  });
  act();
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve(performance.now() - before));
  });
}

/**
 * 本机标尺：80×24 格整屏 Canvas 2D 绘制（底色块 + 字形）的中位耗时，与 terminal-view 门禁同一算法。
 * 门禁比较「耗时 / 标尺」，抵消机器与浏览器后端的绝对速度差。
 */
export function calibrate(
  cellSize: { width: number; height: number },
  batches = 8,
  perBatch = 6,
): number {
  const cols = 80;
  const rows = 24;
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
      context.getImageData(0, 0, 1, 1);
    }
    samples.push((performance.now() - begin) / perBatch);
  }
  return distribution(samples).p50;
}

/** 模拟 agent 输出的一行（与 terminal-view 门禁相同）：SGR 颜色、中英混排、行尾换行。 */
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
