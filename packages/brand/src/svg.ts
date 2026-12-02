import { dotsPath, mainMarkDots, nebulaColor, smallMarkDots } from "./mark.ts";

/** 标的画法：主版或小尺寸版；单色给颜色（含 `currentColor`），彩色用深底星云版。 */
export type MarkPaint = { kind: "mono"; color: string } | { kind: "nebula" };

/** 主版可单色可星云；小尺寸版只有单色（星云版 16px 也用单色 `NEBULA_SMALL`）。 */
export type MarkVariant =
  | { variant: "main"; paint: MarkPaint }
  | { variant: "small"; paint: Extract<MarkPaint, { kind: "mono" }> };

export type MarkSvgOptions = MarkVariant & {
  /** 输出画布边长（像素或 viewBox 单位）。 */
  size: number;
  /** 标所占的方框边长，居中；默认铺满画布。 */
  box?: number;
  /** 底板：圆角矩形，默认铺满画布；`stroke` 是内描边（如深色图标的一圈亮边）。 */
  plate?: {
    color: string;
    inset?: number;
    radius?: number;
    stroke?: { color: string; width: number };
  };
  /** 额外写进 `<svg>` 的 `<style>`，如 favicon 跟随深浅色。 */
  style?: string;
};

const num = (n: number) => String(Number(n.toFixed(3)));

function markGroup(options: MarkSvgOptions): string {
  const box = options.box ?? options.size;
  const offset = (options.size - box) / 2;
  const scale = box / 24;
  const transform = `translate(${num(offset)} ${num(offset)}) scale(${num(scale)})`;
  if (options.paint.kind === "mono") {
    const dots = options.variant === "main" ? mainMarkDots() : smallMarkDots();
    return `<path class="mark" transform="${transform}" fill="${options.paint.color}" d="${dotsPath(dots)}"/>`;
  }
  const paths = mainMarkDots().map(
    (dot) => `<path fill="${nebulaColor(dot, "dark")}" d="${dotsPath([dot])}"/>`,
  );
  return `<g transform="${transform}">${paths.join("")}</g>`;
}

function plateElement(options: MarkSvgOptions): string {
  const { plate, size } = options;
  if (!plate) return "";
  const inset = plate.inset ?? 0;
  const side = size - 2 * inset;
  const radius = plate.radius ?? 0;
  const rect = `<rect x="${num(inset)}" y="${num(inset)}" width="${num(side)}" height="${num(side)}" rx="${num(radius)}" fill="${plate.color}"/>`;
  if (!plate.stroke) return rect;
  const half = plate.stroke.width / 2;
  return (
    rect +
    `<rect x="${num(inset + half)}" y="${num(inset + half)}" width="${num(side - 2 * half)}" height="${num(side - 2 * half)}" rx="${num(Math.max(0, radius - half))}" fill="none" stroke="${plate.stroke.color}" stroke-width="${num(plate.stroke.width)}"/>`
  );
}

/** 一张完整的 SVG：可选底板加居中的标。输出确定，同一组参数逐字相同。 */
export function markSvg(options: MarkSvgOptions): string {
  const size = num(options.size);
  const style = options.style ? `<style>${options.style}</style>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    style +
    plateElement(options) +
    markGroup(options) +
    `</svg>\n`
  );
}
