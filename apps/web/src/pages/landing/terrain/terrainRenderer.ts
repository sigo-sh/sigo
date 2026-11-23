/**
 * 首页背景「山脊线地形」的 canvas 渲染器（设计稿 `web-home.dc.html` 的 `drawTerrain` 逐段移植）。
 *
 * 一片带遮挡的 ridgeline 地形，每座山 = Agent 盯的一个市场；一个光点沿山脊在市场间巡游，
 * 峰顶挂行情标签。**纯命令式、无 React**：位置 / 深度 / 高度 / 宽度全是世界坐标，是展示用的
 * 几何量而不是金融值（价格涨跌只以已格式化的字符串进来），不受 BigNumber 铁律约束。
 *
 * 每个 canvas 一个 `createTerrainRenderer()` 实例——峰顶跟踪（`tops`）带帧间状态，不能模块共享。
 */

/** 峰：`x` 横向位置 / `d` 深度（0 远 1 近）/ `a` 高度 / `s` 宽度；`onPhone: false` = 窄屏不画标签与哨兵。 */
interface Peak {
  readonly coin: string;
  readonly x: number;
  readonly d: number;
  readonly a: number;
  readonly s: number;
  readonly onPhone: boolean;
}

/** 下标顺序即 `TERRAIN_COINS` 的顺序（BTC / ETH / SOL / HYPE），`labels[i]` 与之一一对应。 */
const BTC_PEAK: Peak = { coin: "BTC", x: 0.22, d: 0.52, a: 1.0, s: 0.2, onPhone: true };
const PEAKS: readonly Peak[] = [
  BTC_PEAK,
  { coin: "ETH", x: -0.48, d: 0.72, a: 0.62, s: 0.2, onPhone: false },
  { coin: "SOL", x: 0.78, d: 0.9, a: 0.6, s: 0.17, onPhone: false },
  { coin: "HYPE", x: -0.12, d: 0.36, a: 0.36, s: 0.12, onPhone: true },
];

/** 窄屏断点（与 `TerrainCanvas` 的 measure 同值）。 */
export const TERRAIN_NARROW = 720;
/** reduced-motion 时定格的时刻。 */
export const TERRAIN_STILL_TIME = 12;
/** 开场「平面隆起成山」时长。 */
export const TERRAIN_INTRO_MS = 2200;

const TWIST = 0.75;
const LENS_R = 170;
const LIGHT_R = 120;
const SENTRY_PERIOD = [28, 34, 31, 25] as const;
const LEG = 9.5;
const TRAVEL = 7;
const TOP_RANGE = 0.14;

export type TerrainTone = "up" | "down" | "flat";

/** 峰顶标签内容：已格式化的字符串，渲染器不做任何数值运算。 */
export interface TerrainLabel {
  readonly coin: string;
  readonly price: string;
  readonly change: string;
  readonly tone: TerrainTone;
}

export interface TerrainPointer {
  x: number;
  y: number;
  k: number;
}

export interface TerrainFrame {
  /** 世界时间（秒）。 */
  readonly time: number;
  readonly fg: string;
  readonly bg: string;
  readonly long: string;
  readonly short: string;
  readonly mono: string;
  /** 下标对齐 `PEAKS`；`undefined` = 无真数据，该峰不画标签（真数据或省略）。 */
  readonly labels: readonly (TerrainLabel | undefined)[];
  /** 鼠标视差横移（px）。 */
  readonly shift: number;
  /** 开场进度 0–1。 */
  readonly intro: number;
  /** reduced-motion：不画巡游光点与哨兵。 */
  readonly still: boolean;
  readonly pointer: TerrainPointer;
  /** 文案块底边（窄屏下山脊要躲到它下面）。 */
  readonly copyBottom: number;
}

interface PeakTop {
  x: number;
  d: number;
  tx: number;
  td: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function withAlpha(color: string, a: number): string {
  // 透明度是绘制参数不是金额；取三位小数只为让 color 字符串短一点。
  const v = String(Math.round(a * 1000) / 1000);
  const m = /^rgba?\(([^)/]+)\)$/.exec(color);
  const inner = m?.[1];
  if (inner !== undefined && inner.includes(",")) {
    return `rgba(${inner.split(",").slice(0, 3).join(",")},${v})`;
  }
  return color.replace(/\s*\/[^)]*\)$/, ")").replace(/\)$/, ` / ${v})`);
}

/** 同色全透明，给渐变做起点。 */
function clearOf(color: string): string {
  const m = /^rgba?\(([^)]+)\)$/.exec(color);
  const inner = m?.[1];
  if (inner !== undefined) {
    const parts = inner.split(",").slice(0, 3);
    if (parts.length === 3) return `rgba(${parts.join(",")},0)`;
  }
  if (color.endsWith(")") && !color.includes("/")) return color.replace(/\)$/, " / 0)");
  return "transparent";
}

export interface TerrainRenderer {
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, frame: TerrainFrame): void;
}

export function createTerrainRenderer(): TerrainRenderer {
  // warp 的两个输出槽（避免每次采样分配数组）。
  let qx = 0;
  let qd = 0;
  const topsByKey = new Map<string, PeakTop[]>();

  // 时空弯曲：整张面连续可导；一层绕 BTC 的旋涡 + 几层正弦，线条像被引力拖拽的网格。
  function warp(x: number, d: number, time: number) {
    const t = time * 0.12;
    const bx = x - BTC_PEAK.x;
    const bd = d - BTC_PEAK.d;
    const ang = TWIST * Math.exp(-(bx * bx + bd * bd) / 0.32);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const tx = BTC_PEAK.x + bx * ca - bd * sa;
    const td = BTC_PEAK.d + bx * sa + bd * ca;
    qx =
      tx +
      0.11 * Math.sin(td * 5.3 + tx * 1.9 + 0.22 * Math.sin(t)) +
      0.04 * Math.sin(td * 11.7 - tx * 3.3 - 0.22 * Math.sin(t * 0.7));
    qd = td + 0.06 * Math.sin(tx * 4.1 - td * 2.3 + 0.22 * Math.cos(t * 0.8));
  }

  // 峰用长尾函数：远处的线也朝山体弯过去，而不是高斯那样很快归零
  function heightAt(x: number, d: number, time: number): number {
    warp(x, d, time);
    let y = 0;
    PEAKS.forEach((p, i) => {
      const dx = qx - p.x;
      const dz = qd - p.d;
      const q = 1 + (dx * dx + dz * dz * 1.6) / (p.s * p.s);
      y += (p.a * (1 + 0.02 * Math.sin(time * 0.31 + i * 1.9))) / (q * Math.sqrt(q));
    });
    return y + 0.03 * Math.sin(qx * 3.1 + qd * 6.2 + time * 0.12);
  }

  // 反解 warp，得到峰心此刻所在的世界坐标；随时间连续变化，标签不会跳
  function peakCenter(p: Peak, time: number) {
    let x = p.x;
    let d = p.d;
    for (let k = 0; k < 8; k += 1) {
      warp(x, d, time);
      x += (p.x - qx) * 0.7;
      d += (p.d - qd) * 0.7;
    }
    return { x, d };
  }

  // 峰顶跟踪：每帧从上一帧的位置就近爬到屏幕最高点，再低通一下。
  // 限制在峰心附近，矮峰不会顺着坡爬到大山上；首帧全域找一次。
  function trackPeaks(
    narrow: boolean,
    h: number,
    base: number,
    lift: number,
    sOf: (d: number) => number,
    time: number,
  ): PeakTop[] {
    const key = `${narrow ? "n" : "w"}${h}`;
    const screenY = (x: number, d: number) => (base - heightAt(x, d, time) * lift) * sOf(d);
    let tops = topsByKey.get(key);
    const first = tops === undefined;
    if (tops === undefined) {
      tops = PEAKS.map(() => ({ x: 0, d: 0, tx: 0, td: 0 }));
      topsByKey.set(key, tops);
    }
    PEAKS.forEach((p, i) => {
      const st = tops[i];
      if (!st) return;
      const c = peakCenter(p, time);
      const clampX = (x: number) => Math.max(c.x - TOP_RANGE, Math.min(c.x + TOP_RANGE, x));
      const clampD = (d: number) => Math.max(c.d - TOP_RANGE, Math.min(c.d + TOP_RANGE, d));
      if (first) {
        let best = Infinity;
        for (let od = -TOP_RANGE; od <= TOP_RANGE + 0.001; od += 0.02) {
          for (let ox = -TOP_RANGE; ox <= TOP_RANGE + 0.001; ox += 0.02) {
            const v = screenY(c.x + ox, c.d + od);
            if (v < best) {
              best = v;
              st.tx = c.x + ox;
              st.td = c.d + od;
            }
          }
        }
      }
      let x = clampX(st.tx);
      let d = clampD(st.td);
      let v = screenY(x, d);
      for (let step = 0.016; step > 0.0005; step /= 2) {
        for (const [ax, ad] of [
          [step, 0],
          [-step, 0],
          [0, step],
          [0, -step],
        ] as const) {
          const nx = clampX(x + ax);
          const nd = clampD(d + ad);
          const nv = screenY(nx, nd);
          if (nv < v) {
            v = nv;
            x = nx;
            d = nd;
          }
        }
      }
      st.tx = x;
      st.td = d;
      st.x = first ? x : st.x + (x - st.x) * 0.06;
      st.d = first ? d : st.d + (d - st.d) * 0.06;
    });
    return tops;
  }

  interface AgentState {
    readonly x: number;
    readonly d: number;
    readonly peak: number;
    readonly dwell: number;
  }

  // Agent 巡游：无状态，给定时刻算出它在两座山之间的世界坐标；到站后停留一会儿
  function agentAt(tau: number, route: readonly number[], tops: readonly PeakTop[]): AgentState {
    const total = route.length * LEG;
    const c = ((tau % total) + total) % total;
    const i = Math.floor(c / LEG);
    const into = c - i * LEG;
    const fromIdx = route[i] ?? 0;
    const toIdx = route[(i + 1) % route.length] ?? 0;
    const from = tops[fromIdx];
    const to = tops[toIdx];
    if (!from || !to) return { x: 0, d: 0, peak: -1, dwell: 0 };
    if (into >= TRAVEL) {
      return { x: to.x, d: to.d, peak: toIdx, dwell: (into - TRAVEL) / (LEG - TRAVEL) };
    }
    const f = into / TRAVEL;
    const e = f * f * (3 - 2 * f);
    return {
      x: from.x + (to.x - from.x) * e,
      d: from.d + (to.d - from.d) * e + 0.05 * Math.sin(Math.PI * e),
      peak: -1,
      dwell: 0,
    };
  }

  function draw(ctx: CanvasRenderingContext2D, w: number, h: number, frame: TerrainFrame) {
    const { time, fg, bg } = frame;
    const narrow = w < TERRAIN_NARROW;
    const shift = frame.shift;
    const cx = (narrow ? w * 0.5 : w * 0.6) + shift;
    const y0 = narrow ? Math.max(h * 0.5, frame.copyBottom + h * 0.2) : h * 0.27;
    const xs = narrow ? w * 0.95 : w * 0.62;
    const base = narrow ? h * 0.15 : h * 0.34;
    const lift = narrow ? h * 0.17 : h * 0.4;
    const rows = narrow ? 72 : 96;
    const sFar = 0.42;
    const sNear = 3.4;
    const sOf = (d: number) => sFar * Math.pow(sNear / sFar, 1 - d);
    // 开场：平面隆起成山；raw 是 0–1 的线性进度
    const raw = clamp01(frame.intro);
    const rise = clamp01(raw / 0.72);
    const intro = 1 - Math.pow(1 - rise, 3);
    // 鼠标引力：光标是一个质量，把附近的线朝自己拉弯
    const pt = frame.pointer;
    const lens = (sx: number, y: number) => {
      if (pt.k < 0.01) return y;
      const dx = sx - pt.x;
      if (Math.abs(dx) > LENS_R * 2.6) return y;
      const dy = pt.y - y;
      return y + dy * 0.38 * pt.k * Math.exp(-(dx * dx + dy * dy) / (LENS_R * LENS_R));
    };

    const tops = trackPeaks(narrow, h, base, lift, sOf, time);
    const project = (x: number, d: number): [number, number] => {
      const ps = sOf(d);
      const sx = cx + x * xs * ps;
      return [sx, lens(sx, y0 + (base - heightAt(x, d, time) * intro * lift) * ps)];
    };
    // 被更近的山脊挡住时淡出，光点才像真的在曲面上走
    const visibleAt = (d: number, sx: number, sy: number) => {
      let vis = 1;
      for (let dd = d - 0.03; dd > 0 && vis > 0; dd -= 0.05) {
        const ps = sOf(dd);
        const ry = lens(
          sx,
          y0 + (base - heightAt((sx - cx) / (xs * ps), dd, time) * intro * lift) * ps,
        );
        vis = Math.min(vis, clamp01((ry - sy + 8) / 8));
      }
      return vis;
    };
    // 往返而不是闭环：不用横穿整个画面
    const route: readonly number[] = narrow ? [3, 0] : [1, 3, 0, 2, 0, 3];
    const agent = frame.still ? null : agentAt(time, route, tops);
    const agentFade = clamp01((raw - 0.9) / 0.1);
    const head = agent ? project(agent.x, agent.d) : null;
    const headVis = agent && head ? visibleAt(agent.d, head[0], head[1]) * agentFade : 0;

    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = "round";
    const step = 3;
    const ys = new Float32Array(Math.ceil((w + step * 2) / step) + 2);
    const hs = new Float32Array(ys.length);
    for (let r = 0; r < rows; r += 1) {
      const d = 1 - r / (rows - 1);
      const s = sOf(d);
      let n = 0;
      for (let sx = -step; sx <= w + step; sx += step) {
        const hv = heightAt((sx - cx) / (xs * s), d, time) * intro;
        hs[n] = hv;
        ys[n] = lens(sx, y0 + (base - hv * lift) * s);
        n += 1;
      }
      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(-step, ys[0] ?? 0);
        // 采样点作控制点、相邻中点作端点，折线变连续曲线
        for (let i = 1; i < n - 1; i += 1) {
          const yi = ys[i] ?? 0;
          const yn = ys[i + 1] ?? 0;
          ctx.quadraticCurveTo(-step + i * step, yi, -step + (i + 0.5) * step, (yi + yn) / 2);
        }
        ctx.lineTo(-step + (n - 1) * step, ys[n - 1] ?? 0);
      };
      // 先用背景色把这条山脊以下填实，挡住后面的线，再描山脊
      trace();
      ctx.lineTo(w + step, h + 10);
      ctx.lineTo(-step, h + 10);
      ctx.closePath();
      ctx.globalAlpha = 1;
      ctx.fillStyle = bg;
      ctx.fill();

      const near = 1 - d;
      ctx.globalAlpha = 0.7 * Math.min(1, near * 2.4 + 0.1);
      ctx.lineWidth = 0.5 + 0.6 * near;
      // 亮度随高度走（峰亮谷暗）；桌面再叠文案区留白：远处的线更靠右才显形，近处的线铺满全宽
      const f0 = w * (0.4 - 0.56 * near);
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      for (let k = 0; k <= 16; k += 1) {
        const xk = (k / 16) * w;
        const idx = Math.round((xk + step) / step);
        const bright = 0.6 + 0.4 * Math.min(1, (hs[idx] ?? 0) / 0.75);
        const fade = narrow ? 1 : clamp01((xk - f0) / (w * 0.26));
        let shine = 0;
        if (headVis > 0 && head) {
          const hx = xk - head[0];
          const hy = (ys[idx] ?? 0) - head[1];
          shine =
            0.8 *
            headVis *
            Math.exp(-(hx * hx + hy * hy) / (LIGHT_R * LIGHT_R)) *
            (0.3 + 0.7 * fade);
        }
        grad.addColorStop(k / 16, withAlpha(fg, Math.min(1, bright * fade + shine)));
      }
      ctx.strokeStyle = grad;
      trace();
      ctx.stroke();
    }

    // 风险声明压在线上不好读：底部把线淡出
    const footTop = h - (narrow ? 120 : 84);
    const foot = ctx.createLinearGradient(0, footTop, 0, h - 8);
    foot.addColorStop(0, clearOf(bg));
    foot.addColorStop(1, bg);
    ctx.globalAlpha = 1;
    ctx.fillStyle = foot;
    ctx.fillRect(0, footTop, w, h - footTop);

    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    if (agent && head && agentFade > 0) {
      // 哨兵：每座带标签的山一个小光点，沿等高线绕峰慢转；比主光点小而淡，不照亮网格。
      // 主光点到站时对应哨兵提亮，像一次交接。
      PEAKS.forEach((p, i) => {
        const top = tops[i];
        if (!top || (narrow && !p.onPhone)) return;
        const period = SENTRY_PERIOD[i] ?? 30;
        const orbit = (at: number) => {
          const a = (at / period) * Math.PI * 2 + i * 1.7;
          return { x: top.x + p.s * 0.5 * Math.cos(a), d: top.d + p.s * 0.45 * Math.sin(a) };
        };
        const handoff = agent.peak === i ? Math.sin(Math.PI * agent.dwell) : 0;
        const now = orbit(time);
        const sPos = project(now.x, now.d);
        // 靠近文案区时淡出，不从副标题上穿过
        const clearOfCopy = narrow ? 1 : clamp01((sPos[0] - w * 0.38) / (w * 0.06));
        const level = agentFade * clearOfCopy * (0.8 + 0.2 * handoff);
        let last = sPos;
        ctx.strokeStyle = fg;
        ctx.lineWidth = 1;
        for (let k = 1; k <= 14; k += 1) {
          const q = orbit(time - k * 0.06);
          const cur = project(q.x, q.d);
          ctx.globalAlpha =
            level * 0.75 * Math.pow(1 - k / 14, 1.5) * visibleAt(q.d, cur[0], cur[1]);
          ctx.beginPath();
          ctx.moveTo(last[0], last[1]);
          ctx.lineTo(cur[0], cur[1]);
          ctx.stroke();
          last = cur;
        }
        const sVis = visibleAt(now.d, sPos[0], sPos[1]);
        ctx.fillStyle = fg;
        ctx.globalAlpha = level * sVis * 0.22;
        ctx.beginPath();
        ctx.arc(sPos[0], sPos[1], 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = level * sVis;
        ctx.beginPath();
        ctx.arc(sPos[0], sPos[1], 1.7 + 0.4 * handoff, 0, Math.PI * 2);
        ctx.fill();
      });
      // 拖尾：往回取样同一条路径，越旧越淡越细
      const trail = 45;
      let prev = head;
      ctx.strokeStyle = fg;
      ctx.lineCap = "round";
      for (let k = 1; k <= trail; k += 1) {
        const q = agentAt(time - k * 0.055, route, tops);
        const cur = project(q.x, q.d);
        const left = 1 - k / trail;
        ctx.globalAlpha = agentFade * 0.75 * Math.pow(left, 1.6) * visibleAt(q.d, cur[0], cur[1]);
        ctx.lineWidth = 0.5 + 1.5 * Math.pow(left, 1.5);
        ctx.beginPath();
        ctx.moveTo(prev[0], prev[1]);
        ctx.lineTo(cur[0], cur[1]);
        ctx.stroke();
        prev = cur;
      }
      ctx.lineCap = "butt";
      // 到站后停在峰顶呼吸
      const breath = agent.peak < 0 ? 0 : Math.sin(Math.PI * agent.dwell);
      const haloR = 14 + 4 * breath;
      const halo = ctx.createRadialGradient(head[0], head[1], 0, head[0], head[1], haloR);
      halo.addColorStop(0, withAlpha(fg, 0.42));
      halo.addColorStop(0.35, withAlpha(fg, 0.14));
      halo.addColorStop(1, withAlpha(fg, 0));
      ctx.globalAlpha = headVis;
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(head[0], head[1], haloR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(head[0], head[1], 2.2 + 0.6 * breath, 0, Math.PI * 2);
      ctx.fill();
    }

    // 峰顶标签
    const fontSize = narrow ? 10 : 11;
    PEAKS.forEach((p, i) => {
      const label = frame.labels[i];
      const peakTop = tops[i];
      if (!label || !peakTop || (narrow && !p.onPhone)) return;
      const la = clamp01((raw - 0.62 - i * 0.07) / 0.16);
      if (la <= 0) return;
      // Agent 到站：标签提亮，圆点荡开一圈
      const dwell = agent && agent.peak === i ? agent.dwell : -1;
      const glow = dwell < 0 ? 0 : Math.sin(Math.PI * dwell);
      // 位置固定，只跟着山体一起缓慢起伏
      const ps = sOf(peakTop.d);
      const sx = cx + peakTop.x * xs * ps;
      const sy = lens(sx, y0 + (base - heightAt(peakTop.x, peakTop.d, time) * intro * lift) * ps);
      const col = label.tone === "up" ? frame.long : label.tone === "down" ? frame.short : fg;
      ctx.font = `500 ${fontSize}px ${frame.mono}`;
      const coinW = ctx.measureText(label.coin).width;
      const priceW = ctx.measureText(label.price).width;
      const bw = 8 + coinW + 10 + priceW + 8;
      const bh = narrow ? 36 : 40;
      // 标签朝左还是朝右不看鼠标视差，否则移动鼠标时会翻边
      const restX = sx - shift;
      let tx = restX + 14;
      if (tx + bw > w - 8) tx = restX - 14 - bw;
      if (tx < 8) tx = Math.max(8, Math.min(w - bw - 8, restX + 14));
      tx += shift;
      const ty = Math.max(8, sy - bh - 14);

      ctx.globalAlpha = la;
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
      ctx.fill();
      if (dwell >= 0) {
        ctx.globalAlpha = (1 - dwell) * 0.5 * la;
        ctx.strokeStyle = fg;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, 3 + dwell * 16, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = (0.45 + 0.4 * glow) * la;
      ctx.strokeStyle = fg;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx > sx ? tx : tx + bw, ty + bh);
      ctx.stroke();

      ctx.globalAlpha = 0.92 * la;
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(tx, ty, bw, bh, 6);
      ctx.fill();
      ctx.globalAlpha = (0.22 + 0.4 * glow) * la;
      ctx.stroke();

      const lx = tx + 8;
      const row1 = ty + bh * 0.32;
      ctx.globalAlpha = la;
      ctx.fillStyle = fg;
      ctx.fillText(label.coin, lx, row1);
      ctx.globalAlpha = 0.72 * la;
      ctx.fillText(label.price, lx + coinW + 10, row1);
      ctx.globalAlpha = la;
      ctx.fillStyle = col;
      ctx.fillText(label.change, lx, ty + bh * 0.72);
    });
    ctx.globalAlpha = 1;
  }

  return { draw };
}
