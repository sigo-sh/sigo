/**
 * Sigo 网点圆 S 标识的几何。参数以 `docs/design/BrandHalftone.dc.html`（品牌 · Sigo 标识（定稿））为准，
 * 决策见 `docs/design/decisions/0042-brand-mark-halftone-s.md`。坐标都在 24 × 24 单位画布里，圆心 (12, 12)。
 */

/** 一个网点：圆心与半径，单位同 24 × 24 画布。 */
export type MarkDot = { x: number; y: number; r: number };

/** 主版网点额外带的量：`k` 是贴近 S（或旋臂）的程度 0…1，配色用。 */
export type MainMarkDot = MarkDot & { k: number };

/** 画布中心，也是外圆圆心。 */
export const MARK_CENTER = 12;
/** 所有点都在这个圆里：点中心到圆心距离 + 点半径 ≤ 它。 */
export const MARK_OUTER_RADIUS = 10.5;

const CONTRAST = 0.55;
const ARMS = 0.12;
/** S 上下两个圆的半径；各走 270°。 */
const S_RADIUS = 3.9;
/** 方格网点铺满的半宽：13 × 13 个点，格距 20 / 12。 */
const GRID_HALF = 10;
const GRID_COUNT = 13;

type Point = readonly [number, number];

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smoothstep = (t: number) => {
  const u = clamp(t);
  return u * u * (3 - 2 * u);
};

/** S 中线：上圆从右侧逆时针走 270°，下圆从顶上顺时针走 270°。 */
function sLine(): Point[] {
  const out: Point[] = [];
  const c = MARK_CENTER;
  for (let i = 0; i <= 80; i++) {
    const a = ((-270 * i) / 80) * (Math.PI / 180);
    out.push([c + S_RADIUS * Math.cos(a), c - S_RADIUS + S_RADIUS * Math.sin(a)]);
  }
  for (let i = 0; i <= 80; i++) {
    const a = ((-90 + (270 * i) / 80) * Math.PI) / 180;
    out.push([c + S_RADIUS * Math.cos(a), c + S_RADIUS + S_RADIUS * Math.sin(a)]);
  }
  return out;
}

/** 旋臂：S 两头顺同一方向外绕，中心对称两条，角度 −45° 起 115°，半径 5.5 → 8.9。 */
function armLine(): Point[] {
  const out: Point[] = [];
  const c = MARK_CENTER;
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const angle = ((-45 + 115 * t) * Math.PI) / 180;
    const rho = 5.5 + 3.4 * t;
    out.push([c + rho * Math.cos(angle), c + rho * Math.sin(angle)]);
    out.push([c - rho * Math.cos(angle), c - rho * Math.sin(angle)]);
  }
  return out;
}

const S_LINE = sLine();
const ARM_LINE = armLine();

function nearest(line: readonly Point[], x: number, y: number): number {
  let min = Infinity;
  for (const [px, py] of line) min = Math.min(min, Math.hypot(x - px, y - py));
  return min;
}

/**
 * 主版：13 × 13 方格网点，点大小按离 S 的远近柔和渐变（对比 0.55），旋臂 0.12，背景点靠边渐隐。
 * 每次调用结果相同，按列优先（x 再 y）排序。
 */
export function mainMarkDots(): MainMarkDot[] {
  const c = MARK_CENTER;
  const step = (2 * GRID_HALF) / (GRID_COUNT - 1);
  const fall = 3.8 - 1.5 * CONTRAST;
  const gamma = 0.95 + 1.1 * CONTRAST;
  const lo = 0.12 - 0.06 * CONTRAST;
  const hi = 0.46 + 0.05 * CONTRAST;
  const dots: MainMarkDot[] = [];
  for (let i = 0; i < GRID_COUNT; i++) {
    for (let j = 0; j < GRID_COUNT; j++) {
      const x = c - GRID_HALF + i * step;
      const y = c - GRID_HALF + j * step;
      const dc = Math.hypot(x - c, y - c);
      if (dc > MARK_OUTER_RADIUS - 0.05) continue;
      let k = Math.pow(clamp(1 - nearest(S_LINE, x, y) / fall), gamma);
      k = Math.max(k, ARMS * Math.pow(clamp(1 - nearest(ARM_LINE, x, y) / 2.4), gamma));
      let r = step * (lo + (hi - lo) * k);
      r *= 0.9 + 0.1 * (1 - Math.min(dc, GRID_HALF) / GRID_HALF);
      // 背景点靠边慢慢变小；S 上的点少受影响。
      const edge = smoothstep((MARK_OUTER_RADIUS - dc) / 3.2);
      r *= edge + (1 - edge) * k * 0.6;
      r = Math.min(r, MARK_OUTER_RADIUS - dc);
      if (r > 0.05) dots.push({ x, y, r, k });
    }
  }
  return dots;
}

/** 小尺寸版 S 点的半径、外环点的半径与个数。 */
const SMALL_S_DOT = 1.05;
const SMALL_RING_DOT = 0.75;
const SMALL_RING_COUNT = 20;

/**
 * 小尺寸版（32px 及以下）：六边形格距 2.6，只留离 S 不到 1.5 的点（半径 1.05），
 * 外加半径 10.5 上的 20 个外环点（半径 0.75）。外环点会伸出 10.5 的圆，但不出 24 单位画布。
 */
export function smallMarkDots(): MarkDot[] {
  const c = MARK_CENTER;
  const step = 2.6;
  const rowHeight = (step * Math.sqrt(3)) / 2;
  const dots: MarkDot[] = [];
  for (let j = -5; j <= 5; j++) {
    for (let i = -5; i <= 5; i++) {
      const x = c + i * step + (j % 2 === 0 ? 0 : step / 2);
      const y = c + j * rowHeight;
      if (Math.hypot(x - c, y - c) > 8.6) continue;
      if (nearest(S_LINE, x, y) < 1.5) dots.push({ x, y, r: SMALL_S_DOT });
    }
  }
  for (let m = 0; m < SMALL_RING_COUNT; m++) {
    const a = (2 * Math.PI * m) / SMALL_RING_COUNT;
    dots.push({
      x: c + MARK_OUTER_RADIUS * Math.cos(a),
      y: c + MARK_OUTER_RADIUS * Math.sin(a),
      r: SMALL_RING_DOT,
    });
  }
  return dots;
}

const fixed = (n: number) => n.toFixed(2);

/** 把网点写成一条 SVG 路径（每个点两段弧），两位小数，与定稿画板逐字一致。 */
export function dotsPath(dots: readonly MarkDot[]): string {
  return dots
    .map(({ x, y, r }) => {
      const radius = `${fixed(r)} ${fixed(r)}`;
      return `M${fixed(x - r)} ${fixed(y)} a${radius} 0 1 0 ${fixed(2 * r)} 0 a${radius} 0 1 0 ${fixed(-2 * r)} 0 Z`;
    })
    .join(" ");
}

/** 星云色环：从左上起绕圆一圈。 */
export const NEBULA_STOPS = ["#5B63F0", "#8B5CF6", "#EC4899", "#22D3EE", "#5B63F0"] as const;
/** 16px 小尺寸版的星云单色。 */
export const NEBULA_SMALL = "#B9A6FF";
/** 浅底压暗的目标墨色。 */
const NEBULA_INK = "#111113";

type Rgb = [number, number, number];

const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

function mix(from: string, to: string, t: number): string {
  const a = toRgb(from);
  const b = toRgb(to);
  const u = clamp(t);
  return `#${a
    .map((v, i) =>
      Math.round(v + (b[i]! - v) * u)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function ramp(t: number): string {
  const u = clamp(t) * (NEBULA_STOPS.length - 1);
  const i = Math.min(NEBULA_STOPS.length - 2, Math.floor(u));
  return mix(NEBULA_STOPS[i]!, NEBULA_STOPS[i + 1]!, u - i);
}

/**
 * 星云彩色版里一个点的颜色：按点相对圆心的方位在色环上取色（起点左上），
 * 深底按贴近 S 的程度向白提亮 55%，浅底向 #111113 压 35%。返回小写 `#rrggbb`。
 */
export function nebulaColor(dot: MainMarkDot, background: "dark" | "light"): string {
  const angle = Math.atan2(dot.y - MARK_CENTER, dot.x - MARK_CENTER);
  const t = ((angle + Math.PI * 0.75) / (Math.PI * 2) + 1) % 1;
  return background === "dark"
    ? mix(ramp(t), "#FFFFFF", dot.k * 0.55)
    : mix(ramp(t), NEBULA_INK, dot.k * 0.35);
}

/**
 * 把网点画成 `size × size` 的覆盖率位图（逐行，0…255），4 × 4 超采样抗锯齿。
 * 给不读图片资源、在代码里生成位图的场景用（如桌面托盘）。
 */
export function markCoverage(dots: readonly MarkDot[], size: number): Uint8Array {
  const unit = size / 24;
  const scaled = dots.map(({ x, y, r }) => ({ x: x * unit, y: y * unit, r2: (r * unit) ** 2 }));
  const inside = (px: number, py: number) =>
    scaled.some(({ x, y, r2 }) => (px - x) ** 2 + (py - y) ** 2 <= r2);
  const alpha = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let covered = 0;
      for (let sy = 0; sy < 4; sy++)
        for (let sx = 0; sx < 4; sx++)
          if (inside(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) covered++;
      alpha[y * size + x] = Math.round((covered / 16) * 255);
    }
  }
  return alpha;
}
