/**
 * 把几何展开成有序的图层描述（纯数据）。
 *
 * 每个元素标 `paint`：`fg` 画形体色，`bg` 画底色（眼睛、分隔缝都是「挖空」）。
 * 同一份图层既能画成带底的图标格（fg / bg 换成两种颜色），也能画成透明挖空标
 * （放进 mask：fg = 白、bg = 黑），保证所有出口形状一致。
 */
import { BIG, SMALL, TIERS, type Candle, type Tier } from "./geometry";

export type Paint = "fg" | "bg";

/** 图层属于哪一部分（动画按部分驱动：小的眨眼、大的呼吸）。 */
export type Part = "big" | "bigEyes" | "gap" | "small" | "smallEyes" | "glint";

export interface Layer {
  readonly tag: "rect" | "ellipse" | "path" | "circle";
  readonly paint: Paint;
  readonly part: Part;
  readonly attrs: Readonly<Record<string, string | number>>;
}

function candleRects(
  o: Candle,
  paint: Paint,
  part: Part,
  extra: Record<string, string | number> = {},
): Layer[] {
  const cx = o.x + o.w / 2 - o.ww / 2;
  return [
    {
      tag: "rect",
      paint,
      part,
      attrs: {
        x: cx,
        y: o.y - o.top,
        width: o.ww,
        height: o.top + o.h / 2,
        rx: o.ww / 2,
        ...extra,
      },
    },
    {
      tag: "rect",
      paint,
      part,
      attrs: {
        x: cx,
        y: o.y + o.h / 2,
        width: o.ww,
        height: o.h / 2 + o.bot,
        rx: o.ww / 2,
        ...extra,
      },
    },
    {
      tag: "rect",
      paint,
      part,
      attrs: { x: o.x, y: o.y, width: o.w, height: o.h, rx: o.r, ...extra },
    },
  ];
}

/** 大的：平顶半闭的睡眼（下半椭圆）。 */
function sleepyEyes(k: number): Layer[] {
  return [30, 42].map((cx) => ({
    tag: "path" as const,
    paint: "bg" as const,
    part: "bigEyes" as const,
    attrs: { d: `M${cx - 4.6 * k},46 A${4.6 * k},${4 * k} 0 0 0 ${cx + 4.6 * k},46 Z` },
  }));
}

/** 小的：睁眼，略斜，看向右。 */
function awakeEyes(k: number): Layer[] {
  return [64, 72].map((cx) => ({
    tag: "ellipse" as const,
    paint: "bg" as const,
    part: "smallEyes" as const,
    attrs: { cx, cy: 60, rx: 3 * k, ry: 4.8 * k, transform: `rotate(8 ${cx} 60)` },
  }));
}

/** 16px 专用：睡眼 = 粗短横，醒眼 = 竖条并拉开间距（至少一个像素宽）。 */
function smallSleepyEyes(): Layer[] {
  return [21, 37].map((x) => ({
    tag: "rect" as const,
    paint: "bg" as const,
    part: "bigEyes" as const,
    attrs: { x, y: 43, width: 12, height: 6, rx: 3 },
  }));
}
function smallAwakeEyes(): Layer[] {
  return [57, 69].map((x) => ({
    tag: "rect" as const,
    paint: "bg" as const,
    part: "smallEyes" as const,
    attrs: { x, y: 55, width: 6.5, height: 11, rx: 3.2 },
  }));
}

function glints(): Layer[] {
  return [63.2, 71.2].map((cx) => ({
    tag: "circle" as const,
    paint: "fg" as const,
    part: "glint" as const,
    attrs: { cx, cy: 58, r: 1 },
  }));
}

export interface MarkLayerOptions {
  readonly tier?: Tier;
  /** 眼睛高光（只在带底的大尺寸图标格里用；挖空标不用） */
  readonly glint?: boolean;
}

/** Twin Candles 的平面图层，按绘制顺序。 */
export function markLayers({ tier = "L", glint }: MarkLayerOptions = {}): Layer[] {
  const t = TIERS[tier];
  const big = { ...BIG, ww: t.ww };
  const small = { ...SMALL, ww: t.ww };
  const gap = t.gap;
  return [
    ...candleRects(big, "fg", "big"),
    ...(t.small ? smallSleepyEyes() : sleepyEyes(t.eye)),
    // 分隔缝：小的外扩一圈底色，把两根切开
    ...candleRects(small, "bg", "gap", {
      stroke: "bg",
      "stroke-width": gap * 2,
      "stroke-linejoin": "round",
    }),
    ...candleRects(small, "fg", "small"),
    ...(t.small ? smallAwakeEyes() : awakeEyes(t.eye)),
    ...((glint ?? t.glint) ? glints() : []),
  ];
}

/**
 * 图层 → React 属性（React-free 的纯数据转换）：属性名转 camelCase，`fg` / `bg` 占位换成实色，
 * 并补上 `fill`。web 组件与启动占位共用，保证两边形状一致。
 */
export function layerProps(
  layer: Layer,
  colors: { fg: string; bg: string },
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(layer.attrs)) {
    const camel = key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[camel] = value === "fg" ? colors.fg : value === "bg" ? colors.bg : value;
  }
  out["fill"] = layer.paint === "fg" ? colors.fg : colors.bg;
  return out;
}
