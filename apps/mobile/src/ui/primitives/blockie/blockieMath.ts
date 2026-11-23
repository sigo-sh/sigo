// Blockie identicon 纯算法（mobile-portfolio-account-shell issue 02）—— 移植设计稿 mockup
// `screen-portfolio.jsx` 的确定性镜像 5×5 blockie：地址 hash 种子 → xorshift rng → 镜像格子 + 配色。
// 纯函数无 React：组件只消费 `computeBlockie`。配色照稿 oklch，RN fill 不支持 oklch，故在此换算成 sRGB。

// 与 mockup 一致的字符串 hash（imul·31 累加，>>>0 取无符号；空串回退 1 避免 0 种子）。
function hashSeed(address: string): number {
  let h = 0;
  for (let i = 0; i < address.length; i++) h = (Math.imul(h, 31) + address.charCodeAt(i)) >>> 0;
  return h || 1;
}

// mulberry32 风格 xorshift：返回 [0,1) 浮点，确定性、仅依赖种子。
function makeRng(seed: number): () => number {
  let s = seed;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// OKLCH → sRGB（CSS Color 4 换算：OKLab → LMS → 线性 sRGB → gamma），越界通道按 [0,1] 截断。
export function oklchToRgb(l: number, c: number, hDeg: number): string {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  const channels = linear.map((v) => {
    const clipped = Math.min(1, Math.max(0, v));
    const encoded = clipped <= 0.0031308 ? 12.92 * clipped : 1.055 * clipped ** (1 / 2.4) - 0.055;
    return Math.round(encoded * 255);
  });
  return `rgb(${channels.join(", ")})`;
}

export interface BlockieData {
  /** 行优先 5×5 = 25 个布尔（左右镜像对称）。true=前景格。 */
  cells: boolean[];
  /** 暗底色（rgb 字符串）。 */
  bg: string;
  /** 亮前景色（rgb 字符串）。 */
  fg: string;
}

export const BLOCKIE_GRID = 5;

export function computeBlockie(address: string): BlockieData {
  const rng = makeRng(hashSeed(address));
  // 先消费一次 rng 定色相（与 mockup 调用顺序一致：色相在格子之前）。
  const hue = Math.floor(rng() * 360);
  const bg = oklchToRgb(0.28, 0.06, hue);
  const fg = oklchToRgb(0.72, 0.13, (hue + 35) % 360);

  const n = BLOCKIE_GRID;
  const half = Math.ceil(n / 2);
  const cells: boolean[] = [];
  for (let y = 0; y < n; y++) {
    const rowHalf: boolean[] = [];
    for (let x = 0; x < half; x++) rowHalf.push(rng() > 0.5);
    // 右半镜像左半，得左右对称。
    for (let x = 0; x < n; x++) cells.push(rowHalf[x < half ? x : n - 1 - x]);
  }
  return { cells, bg, fg };
}
